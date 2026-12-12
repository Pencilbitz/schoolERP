'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Plus } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { VisitorStatusBadge } from '@/features/front-office/status';
import { formatDateTime, initials } from '@/lib/format';
import type { FrontOfficeVisitorLogStatus } from '@/types/database';

export interface VisitorListRow {
  logId: string;
  visitorId: string;
  name: string;
  contact: string;
  photoUrl: string | null;
  isBlacklisted: boolean;
  hostName: string;
  purpose: string;
  checkInAt: string;
  checkOutAt: string | null;
  status: FrontOfficeVisitorLogStatus;
  expectedDurationMinutes: number | null;
}

/** The Reception desk's main working screen. */
export function VisitorsManager({
  visitors,
  overdueThresholdMinutes,
  canEdit,
}: {
  visitors: VisitorListRow[];
  overdueThresholdMinutes: number;
  canEdit: boolean;
}) {
  const router = useRouter();

  const columns = useMemo<ColumnDef<VisitorListRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Visitor',
        meta: 'Visitor',
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar className="size-8">
              <AvatarImage src={row.original.photoUrl ?? undefined} alt="" />
              <AvatarFallback className="text-xs">{initials(row.original.name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                {row.original.name}
                {row.original.isBlacklisted && (
                  <Badge variant="destructive" className="shrink-0">
                    Blacklisted
                  </Badge>
                )}
              </p>
              <p className="truncate text-xs text-muted-foreground">{row.original.contact}</p>
            </div>
          </div>
        ),
      },
      { accessorKey: 'hostName', header: 'Host', meta: 'Host' },
      { accessorKey: 'purpose', header: 'Purpose', meta: 'Purpose' },
      {
        accessorKey: 'checkInAt',
        header: 'Check-in',
        meta: 'Check-in',
        cell: ({ row }) => (
          <span className="text-sm tabular-nums">{formatDateTime(row.original.checkInAt)}</span>
        ),
      },
      {
        accessorKey: 'checkOutAt',
        header: 'Check-out',
        meta: 'Check-out',
        cell: ({ row }) =>
          row.original.checkOutAt ? (
            <span className="text-sm tabular-nums">{formatDateTime(row.original.checkOutAt)}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => (
          <VisitorStatusBadge
            status={row.original.status}
            checkInAt={row.original.checkInAt}
            expectedDurationMinutes={row.original.expectedDurationMinutes}
            overdueThresholdMinutes={overdueThresholdMinutes}
          />
        ),
      },
    ],
    [overdueThresholdMinutes],
  );

  const registerButton = canEdit ? (
    <Button asChild size="sm">
      <Link href="/front-office/visitors/new">
        <Plus className="size-4" aria-hidden />
        Register Visitor
      </Link>
    </Button>
  ) : undefined;

  return (
    <DataTable
      columns={columns}
      data={visitors}
      getRowId={(row) => row.logId}
      searchPlaceholder="Search visitors…"
      emptyTitle="No visitors found"
      emptyDescription="There are no visitors matching your filters."
      emptyAction={registerButton}
      toolbar={() => registerButton}
      onRowClick={(row) => router.push(`/front-office/visitors/${row.visitorId}`)}
    />
  );
}
