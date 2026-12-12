'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { DataTable } from '@/components/shared/data-table';
import { decideLibraryPurchaseRequest } from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
import type { LibraryPurchaseRequestStatus } from '@/types/database';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';

export interface RequestRow {
  id: string;
  requestNo: string;
  libraryName: string;
  requesterName: string;
  status: LibraryPurchaseRequestStatus;
  notes: string | null;
  createdAt: string;
  lines: { bookTitle: string; quantity: number }[];
}

const STATUS_TONE: Record<LibraryPurchaseRequestStatus, 'success' | 'destructive' | 'warning'> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'destructive',
};

export function RequestsList({ requests, mayApprove }: { requests: RequestRow[]; mayApprove: boolean }) {
  const router = useRouter();
  const [deciding, setDeciding] = useState<{ id: string; decision: 'approved' | 'rejected' } | null>(null);
  const [remark, setRemark] = useState('');
  const [pending, startTransition] = useTransition();

  function decide() {
    if (!deciding) return;
    startTransition(async () => {
      const result = await decideLibraryPurchaseRequest({ id: deciding.id, decision: deciding.decision, remark });
      toastResult(result, deciding.decision === 'approved' ? 'Request approved.' : 'Request refused.');
      if (result.ok) {
        setDeciding(null);
        setRemark('');
        router.refresh();
      }
    });
  }

  const columns: ColumnDef<RequestRow, unknown>[] = [
    {
      accessorKey: 'requestNo',
      header: 'Request no.',
      meta: 'Request no.',
      cell: ({ row }) => <span className="font-mono text-sm">{row.original.requestNo}</span>,
    },
    { accessorKey: 'libraryName', header: 'Library', meta: 'Library' },
    { accessorKey: 'requesterName', header: 'Requested by', meta: 'Requested by' },
    {
      id: 'lines',
      header: 'Books',
      meta: 'Books',
      enableSorting: false,
      cell: ({ row }) => (
        <p className="max-w-xs truncate text-sm text-muted-foreground" title={lineSummary(row.original.lines)}>
          {lineSummary(row.original.lines)}
        </p>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      meta: 'Status',
      cell: ({ row }) => (
        <Badge variant={STATUS_TONE[row.original.status]}>{row.original.status}</Badge>
      ),
    },
    {
      accessorKey: 'createdAt',
      header: 'Raised',
      meta: 'Raised',
      cell: ({ row }) => formatDate(row.original.createdAt),
    },
    {
      id: 'actions',
      header: '',
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => {
        if (row.original.status !== 'pending' || !mayApprove) return null;
        if (deciding?.id === row.original.id) {
          return (
            <div className="w-72 space-y-2 py-1">
              <Textarea
                placeholder="Decision remark (required)…"
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                rows={2}
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setDeciding(null)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={decide} disabled={pending || remark.trim().length < 3}>
                  Confirm
                </Button>
              </div>
            </div>
          );
        }
        return (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setDeciding({ id: row.original.id, decision: 'rejected' })}>
              Refuse
            </Button>
            <Button size="sm" onClick={() => setDeciding({ id: row.original.id, decision: 'approved' })}>
              Approve
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={requests}
      getRowId={(row) => row.id}
      searchPlaceholder="Search by request no., library or requester…"
      emptyTitle="No purchase requests"
      emptyDescription="Raise one to ask for books before there is a vendor or an order."
    />
  );
}

function lineSummary(lines: RequestRow['lines']): string {
  if (lines.length === 0) return '—';
  return lines.map((l) => `${l.bookTitle} ×${l.quantity}`).join(', ');
}
