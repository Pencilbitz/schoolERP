'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Plus } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { GatePassStatusBadge } from '@/features/front-office/status';
import { formatDateTime } from '@/lib/format';
import type { FrontOfficeGatePassStatus, FrontOfficeGatePassType } from '@/types/database';

export interface GatePassListRow {
  id: string;
  passNo: string;
  personType: FrontOfficeGatePassType;
  personName: string;
  reason: string;
  validFrom: string;
  validTo: string;
  status: FrontOfficeGatePassStatus;
  isEmergency: boolean;
}

export function GatePassManager({
  passes,
  canEdit,
  canApprove,
}: {
  passes: GatePassListRow[];
  canEdit: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();

  const columns = useMemo<ColumnDef<GatePassListRow, unknown>[]>(
    () => [
      {
        accessorKey: 'passNo',
        header: 'Pass No',
        meta: 'Pass Number',
        cell: ({ row }) => (
          <div className="font-mono text-sm font-medium">{row.original.passNo}</div>
        ),
      },
      {
        accessorKey: 'personName',
        header: 'Person',
        meta: 'Person',
        cell: ({ row }) => (
          <div>
            <div className="font-medium flex items-center gap-2">
              {row.original.personName}
              {row.original.isEmergency && (
                <Badge variant="destructive" className="h-5 text-[10px] px-1.5 rounded-sm">Emergency</Badge>
              )}
            </div>
            <div className="text-xs text-muted-foreground capitalize mt-0.5">{row.original.personType}</div>
          </div>
        ),
      },
      {
        accessorKey: 'reason',
        header: 'Reason',
        meta: 'Reason',
        cell: ({ row }) => (
          <div className="max-w-[200px] truncate text-sm" title={row.original.reason}>
            {row.original.reason}
          </div>
        ),
      },
      {
        accessorKey: 'validity',
        header: 'Validity',
        meta: 'Valid Until',
        cell: ({ row }) => (
          <div className="text-sm">
            <div className="tabular-nums">{formatDateTime(row.original.validFrom)}</div>
            <div className="text-muted-foreground tabular-nums text-xs mt-0.5">to {formatDateTime(row.original.validTo)}</div>
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => <GatePassStatusBadge status={row.original.status} />,
      },
    ],
    [],
  );

  return (
    <div className="space-y-4 mt-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-tight">Gate Passes</h2>
        {canEdit && (
          <Button asChild size="sm">
            <Link href="/front-office/gate-pass/create">
              <Plus className="mr-2 h-4 w-4" aria-hidden />
              Issue Pass
            </Link>
          </Button>
        )}
      </div>

      <DataTable
        columns={columns}
        data={passes}
        searchPlaceholder="Search passes by person..."
        onRowClick={(row) => router.push(`/front-office/gate-pass/${row.id}`)}
      />
    </div>
  );
}
