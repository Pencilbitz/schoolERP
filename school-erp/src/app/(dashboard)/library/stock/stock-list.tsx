'use client';

import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DataTable } from '@/components/shared/data-table';
import {
  LIBRARY_BOOK_CONDITIONS,
  LIBRARY_BOOK_CONDITION_LABELS,
  LIBRARY_BOOK_COPY_STATUS_LABELS,
} from '@/features/library/schema';
import { formatCurrency } from '@/lib/format';

export interface StockRow {
  id: string;
  book_id: string;
  title: string;
  book_code: string | null;
  accession_number: string | null;
  barcode: string | null;
  library: string;
  location: string;
  condition: string;
  status: string;
  value: number;
}

const ALL = '__all__';
const STATUSES = [
  'available',
  'issued',
  'reserved',
  'overdue',
  'lost',
  'damaged',
  'missing',
  'repair',
  'withdrawn',
];

export function StockList({
  rows,
  libraries,
  locations,
}: {
  rows: StockRow[];
  libraries: { id: string; name: string }[];
  locations: { id: string; name: string }[];
}) {
  const [library, setLibrary] = useState(ALL);
  const [location, setLocation] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [condition, setCondition] = useState(ALL);

  const filtered = useMemo(
    () =>
      rows.filter((r) => {
        if (library !== ALL && r.library !== library) return false;
        if (location !== ALL && r.location !== location) return false;
        if (status !== ALL && r.status !== status) return false;
        if (condition !== ALL && r.condition !== condition) return false;
        return true;
      }),
    [rows, library, location, status, condition],
  );

  const totalValue = filtered.reduce((sum, r) => sum + r.value, 0);
  const available = filtered.filter((r) => r.status === 'available').length;

  const columns = useMemo<ColumnDef<StockRow, unknown>[]>(
    () => [
      {
        accessorKey: 'title',
        header: 'Book',
        meta: 'Book',
        cell: ({ row }) => (
          <Link href={`/library/books/${row.original.book_id}`} className="min-w-0 block hover:underline">
            <p className="truncate font-medium">{row.original.title}</p>
            <p className="font-mono text-xs text-muted-foreground">
              {row.original.accession_number} · {row.original.barcode}
            </p>
          </Link>
        ),
      },
      { accessorKey: 'library', header: 'Library', meta: 'Library' },
      { accessorKey: 'location', header: 'Location', meta: 'Location' },
      {
        accessorKey: 'condition',
        header: 'Condition',
        meta: 'Condition',
        cell: ({ row }) => LIBRARY_BOOK_CONDITION_LABELS[row.original.condition as never] ?? row.original.condition,
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant={row.original.status === 'available' ? 'success' : 'outline'}>
            {LIBRARY_BOOK_COPY_STATUS_LABELS[row.original.status] ?? row.original.status}
          </Badge>
        ),
      },
      {
        accessorKey: 'value',
        header: 'Value',
        meta: 'Value',
        cell: ({ row }) => <span className="tabular-nums">{formatCurrency(row.original.value)}</span>,
      },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3 2xl:grid-fill-3">
        <Tile label="Copies" value={String(filtered.length)} />
        <Tile label="Available" value={String(available)} />
        <Tile label="Stock value" value={formatCurrency(totalValue)} />
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        getRowId={(row) => row.id}
        searchPlaceholder="Search by book, accession or barcode…"
        emptyTitle="No copies"
        emptyDescription="Nothing matches these filters."
        toolbar={() => (
          <div className="flex flex-wrap items-center gap-2">
            <Filter value={library} onChange={setLibrary} label="Library" options={libraries.map((l) => l.name)} />
            <Filter value={location} onChange={setLocation} label="Location" options={locations.map((l) => l.name)} />
            <Filter
              value={status}
              onChange={setStatus}
              label="Status"
              options={STATUSES}
              render={(s) => LIBRARY_BOOK_COPY_STATUS_LABELS[s] ?? s}
            />
            <Filter
              value={condition}
              onChange={setCondition}
              label="Condition"
              options={[...LIBRARY_BOOK_CONDITIONS]}
              render={(c) => LIBRARY_BOOK_CONDITION_LABELS[c as never] ?? c}
            />
          </div>
        )}
      />
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-none border bg-card px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function Filter({
  value,
  onChange,
  label,
  options,
  render,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  options: string[];
  render?: (v: string) => string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" className="w-40">
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All {label.toLowerCase()}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o} value={o}>
            {render ? render(o) : o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
