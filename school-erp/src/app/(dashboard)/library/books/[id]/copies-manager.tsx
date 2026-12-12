'use client';

import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { Printer } from '@/components/icons';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { createLibraryBookCopy, updateLibraryBookCopy } from '@/features/library/actions';
import { BarcodePrintSheet, type LabelConfig, type PrintLabel } from '@/features/library/barcode-print-sheet';
import {
  LIBRARY_BOOK_CONDITION_LABELS,
  LIBRARY_BOOK_CONDITIONS,
  LIBRARY_BOOK_COPY_MANUAL_STATUSES,
  LIBRARY_BOOK_COPY_STATUS_LABELS,
  libraryBookCopySchema,
  type LibraryBookCopyInput,
} from '@/features/library/schema';
import type { LibraryBookCopyRow, LibraryLocationRow, LibraryRow } from '@/types/database';

/** A single label, printed at its default size — "reprint one torn label" doesn't need the full workbench's config panel. */
const QUICK_PRINT_CONFIG: LabelConfig = {
  labelSize: 'medium',
  copies: 1,
  showBookTitle: true,
  showAccessionNumber: true,
  showLibraryName: true,
  showBarcode: true,
  showBarcodeValue: true,
  showQr: true,
};

const STATUS_TONE: Record<string, 'success' | 'info' | 'warning' | 'destructive' | 'secondary'> = {
  available: 'success',
  issued: 'info',
  reserved: 'info',
  overdue: 'destructive',
  lost: 'destructive',
  damaged: 'warning',
  repair: 'warning',
  archived: 'secondary',
  withdrawn: 'secondary',
};

export function CopiesManager({
  bookId,
  bookTitle,
  copies,
  libraries,
  locations,
  canEdit,
}: {
  bookId: string;
  bookTitle: string;
  copies: LibraryBookCopyRow[];
  libraries: LibraryRow[];
  locations: LibraryLocationRow[];
  canEdit: boolean;
}) {
  const [printLabel, setPrintLabel] = useState<PrintLabel | null>(null);

  const libraryById = useMemo(() => new Map(libraries.map((l) => [l.id, l])), [libraries]);
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);

  const locationOptions = useMemo(
    () =>
      locations
        .filter((l) => l.archived_at === null)
        .map((l) => ({
          value: l.id,
          label: `${libraryById.get(l.library_id)?.library_name ?? 'Unknown library'} — ${l.name}`,
        })),
    [locations, libraryById],
  );

  const fields = useMemo<ManagedField<LibraryBookCopyInput>[]>(
    () => [
      {
        name: 'library_id',
        label: 'Library',
        type: 'select',
        required: true,
        wide: false,
        options: libraries.map((l) => ({ value: l.id, label: l.library_name })),
      },
      {
        name: 'location_id',
        label: 'Location',
        type: 'select',
        options: locationOptions,
        allowClear: true,
        clearLabel: 'Not shelved yet',
        wide: false,
      },
      {
        name: 'condition',
        label: 'Condition',
        type: 'select',
        options: LIBRARY_BOOK_CONDITIONS.map((c) => ({ value: c, label: LIBRARY_BOOK_CONDITION_LABELS[c] })),
        wide: false,
      },
      {
        name: 'status',
        label: 'Status',
        type: 'select',
        options: LIBRARY_BOOK_COPY_MANUAL_STATUSES.map((s) => ({
          value: s,
          label: LIBRARY_BOOK_COPY_STATUS_LABELS[s],
        })),
        description: 'Issued, reserved and overdue are set automatically once circulation is in use.',
        wide: false,
      },
      { name: 'acquisition_date', label: 'Acquisition date', type: 'date', wide: false },
      { name: 'purchase_price', label: 'Purchase price', type: 'number', min: 0, step: '0.01', wide: false },
      { name: 'current_value', label: 'Current value', type: 'number', min: 0, step: '0.01', wide: false },
      { name: 'rfid_tag_id', label: 'RFID tag ID', wide: false },
      { name: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
    ],
    [libraries, locationOptions],
  );

  const columns = useMemo<ColumnDef<LibraryBookCopyRow, unknown>[]>(
    () => [
      {
        accessorKey: 'accession_number',
        header: 'Accession no.',
        meta: 'Accession no.',
        cell: ({ row }) => (
          <span className="font-mono text-sm">{row.original.accession_number ?? '—'}</span>
        ),
      },
      {
        accessorKey: 'barcode',
        header: 'Barcode',
        meta: 'Barcode',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.barcode ?? '—'}</span>,
      },
      {
        id: 'library',
        header: 'Library / Location',
        meta: 'Library / Location',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-0 text-sm">
            <p className="truncate">{libraryById.get(row.original.library_id)?.library_name ?? '—'}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.location_id ? locationById.get(row.original.location_id)?.name : 'Not shelved'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'condition',
        header: 'Condition',
        meta: 'Condition',
        cell: ({ row }) => LIBRARY_BOOK_CONDITION_LABELS[row.original.condition],
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant={STATUS_TONE[row.original.status] ?? 'outline'}>
            {LIBRARY_BOOK_COPY_STATUS_LABELS[row.original.status]}
          </Badge>
        ),
      },
      {
        id: 'details',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <Button asChild size="sm" variant="ghost">
            <Link href={`/library/books/${bookId}/copies/${row.original.id}`}>Details</Link>
          </Button>
        ),
      },
      {
        id: 'print',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <Button
            size="sm"
            variant="ghost"
            className="gap-1.5"
            onClick={() =>
              setPrintLabel({
                copyId: row.original.id,
                bookTitle,
                accessionNumber: row.original.accession_number ?? '',
                barcode: row.original.barcode ?? '',
                qrCode: row.original.qr_code ?? row.original.barcode ?? '',
                libraryName: libraryById.get(row.original.library_id)?.library_name ?? null,
              })
            }
          >
            <Printer className="size-3.5" aria-hidden />
            Label
          </Button>
        ),
      },
    ],
    [libraryById, locationById, bookTitle, bookId],
  );

  return (
    <>
    <RecordManager
      records={copies}
      columns={columns}
      fields={fields}
      schema={libraryBookCopySchema}
      toDefaults={(record) => ({
        library_id: record?.library_id ?? libraries[0]?.id ?? '',
        location_id: record?.location_id ?? null,
        condition: record?.condition ?? 'new',
        status:
          record?.status && (LIBRARY_BOOK_COPY_MANUAL_STATUSES as readonly string[]).includes(record.status)
            ? (record.status as (typeof LIBRARY_BOOK_COPY_MANUAL_STATUSES)[number])
            : 'available',
        acquisition_date: record?.acquisition_date ?? '',
        purchase_price: record?.purchase_price ?? null,
        current_value: record?.current_value ?? null,
        rfid_tag_id: record?.rfid_tag_id ?? '',
        remarks: record?.remarks ?? '',
      })}
      onCreate={(values) => createLibraryBookCopy(bookId, values)}
      onUpdate={(id, values) => updateLibraryBookCopy(bookId, id, values)}
      describeRecord={(record) => `copy ${record.accession_number ?? record.id}`}
      labels={{
        singular: 'copy',
        plural: 'copies',
        emptyDescription:
          libraries.length === 0
            ? 'Add a library first, under Settings → Library → Libraries.'
            : 'Add the physical copies this school holds of this title.',
      }}
      canEdit={canEdit && libraries.length > 0}
    />
    <BarcodePrintSheet
      open={printLabel !== null}
      onOpenChange={(open) => !open && setPrintLabel(null)}
      labels={printLabel ? [printLabel] : []}
      config={QUICK_PRINT_CONFIG}
    />
    </>
  );
}
