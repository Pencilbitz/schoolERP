'use client';

import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { DataTable } from '@/components/shared/data-table';
import { LIBRARY_SV_SESSION_STATUS_LABELS } from '@/features/library/schema';
import { formatDate } from '@/lib/format';
import type { LibrarySVSessionCatalogueRow, LibrarySVSessionStatus } from '@/types/database';

const STATUS_TONE: Record<LibrarySVSessionStatus, 'success' | 'destructive' | 'warning' | 'secondary'> = {
  open: 'warning',
  pending_approval: 'warning',
  approved: 'success',
  rejected: 'destructive',
  cancelled: 'secondary',
};

export function SessionsList({ sessions }: { sessions: LibrarySVSessionCatalogueRow[] }) {
  const columns: ColumnDef<LibrarySVSessionCatalogueRow, unknown>[] = [
    {
      accessorKey: 'session_number',
      header: 'Session',
      meta: 'Session',
      cell: ({ row }) => (
        <Link href={`/library/stock-verification/${row.original.id}`} className="font-mono text-sm hover:underline">
          {row.original.session_number}
        </Link>
      ),
    },
    { accessorKey: 'library_name', header: 'Library', meta: 'Library' },
    {
      id: 'scope',
      header: 'Scope',
      meta: 'Scope',
      cell: ({ row }) => (
        <span className="text-muted-foreground">{row.original.location_name ?? 'Whole library'}</span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      meta: 'Status',
      cell: ({ row }) => (
        <Badge variant={STATUS_TONE[row.original.status]}>
          {LIBRARY_SV_SESSION_STATUS_LABELS[row.original.status]}
        </Badge>
      ),
    },
    {
      accessorKey: 'scan_count',
      header: 'Scans',
      meta: 'Scans',
      cell: ({ row }) => <span className="tabular-nums">{row.original.scan_count}</span>,
    },
    {
      accessorKey: 'discrepancy_count',
      header: 'Findings',
      meta: 'Findings',
      cell: ({ row }) => <span className="tabular-nums">{row.original.discrepancy_count}</span>,
    },
    {
      accessorKey: 'started_at',
      header: 'Started',
      meta: 'Started',
      cell: ({ row }) => formatDate(row.original.started_at),
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={sessions}
      getRowId={(row) => row.id}
      searchPlaceholder="Search by session number or library…"
      emptyTitle="No stock verification sessions"
      emptyDescription="Start one to check a library's shelves against what the system expects."
    />
  );
}
