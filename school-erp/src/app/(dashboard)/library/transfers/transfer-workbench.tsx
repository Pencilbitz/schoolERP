'use client';

import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import { ArrowRightLeft, Loader2 } from '@/components/icon-set';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DataTable } from '@/components/shared/data-table';
import { transferLibraryCopies } from '@/features/library/actions';
import { LIBRARY_BOOK_COPY_STATUS_LABELS } from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import type { LibraryBookCopyStatus } from '@/types/database';

interface CopyOption {
  id: string;
  book_id: string;
  library_id: string;
  location_id: string | null;
  accession_number: string | null;
  barcode: string | null;
  status: LibraryBookCopyStatus;
}
interface BookOption {
  id: string;
  title: string;
}
interface LibraryOption {
  id: string;
  library_name: string;
}
interface LocationOption {
  id: string;
  library_id: string;
  name: string;
  code: string;
}

const ALL = '__all__';
const NONE = '__none__';

/** A currently-issued copy can't be relocated (library_transfer_copies, 0214) — kept out of the picker entirely. */
export function TransferWorkbench({
  copies,
  books,
  libraries,
  locations,
}: {
  copies: CopyOption[];
  books: BookOption[];
  libraries: LibraryOption[];
  locations: LocationOption[];
}) {
  const router = useRouter();
  const [libraryFilter, setLibraryFilter] = useState(ALL);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [destLibrary, setDestLibrary] = useState('');
  const [destLocation, setDestLocation] = useState(NONE);
  const [notes, setNotes] = useState('');
  const [pending, startTransfer] = useTransition();

  const bookById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const libraryById = useMemo(() => new Map(libraries.map((l) => [l.id, l])), [libraries]);

  const movable = useMemo(() => copies.filter((c) => c.status !== 'issued'), [copies]);
  const filteredCopies = useMemo(
    () => (libraryFilter === ALL ? movable : movable.filter((c) => c.library_id === libraryFilter)),
    [movable, libraryFilter],
  );
  const destLocationOptions = useMemo(
    () => locations.filter((l) => l.library_id === destLibrary),
    [locations, destLibrary],
  );

  const selectedIds = Object.keys(selection).filter((id) => selection[id]);

  function submit() {
    if (selectedIds.length === 0 || !destLibrary) return;
    startTransfer(async () => {
      const result = await transferLibraryCopies({
        copy_ids: selectedIds,
        library_id: destLibrary,
        location_id: destLocation === NONE ? null : destLocation,
        notes: notes.trim() || null,
      });
      toastResult(result, result.ok ? `${result.data.moved} copy(ies) moved.` : undefined);
      if (result.ok) {
        setSelection({});
        setNotes('');
        router.refresh();
      }
    });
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
        id: 'library',
        header: 'Current library',
        meta: 'Current library',
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {libraryById.get(row.original.library_id)?.library_name ?? '—'}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => <Badge variant="secondary">{LIBRARY_BOOK_COPY_STATUS_LABELS[row.original.status]}</Badge>,
      },
    ],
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
            <span className="ml-auto text-sm text-muted-foreground">{selectedIds.length} selected</span>
          </div>

          <DataTable
            columns={columns}
            data={filteredCopies}
            getRowId={(row) => row.id}
            rowSelection={selection}
            onRowSelectionChange={setSelection}
            searchPlaceholder="Search by book or accession no.…"
            emptyTitle="No movable copies"
            emptyDescription="Every copy is either issued or already withdrawn."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Move to</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Destination library</Label>
            <Select
              value={destLibrary}
              onValueChange={(v) => {
                setDestLibrary(v);
                setDestLocation(NONE);
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="Pick a library" />
              </SelectTrigger>
              <SelectContent>
                {libraries.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.library_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Destination location</Label>
            <Select value={destLocation} onValueChange={setDestLocation} disabled={!destLibrary}>
              <SelectTrigger>
                <SelectValue placeholder="Not shelved yet" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not shelved yet</SelectItem>
                {destLocationOptions.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="transfer-notes">Notes</Label>
            <Input id="transfer-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
          </div>

          <Button
            className="sm:col-span-3"
            onClick={submit}
            disabled={pending || selectedIds.length === 0 || !destLibrary}
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <ArrowRightLeft className="size-4" aria-hidden />
            )}
            Move {selectedIds.length || ''} copy(ies)
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
