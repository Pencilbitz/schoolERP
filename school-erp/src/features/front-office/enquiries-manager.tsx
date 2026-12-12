'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Plus } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo } from 'react';

import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { EnquiryStatusBadge } from '@/features/front-office/status';
import { ENQUIRY_TYPE_LABELS } from '@/features/front-office/schema';
import { formatDateTime } from '@/lib/format';
import type { FrontOfficeEnquiryStatus, FrontOfficeEnquiryType } from '@/types/database';

export interface EnquiryListRow {
  id: string;
  enquiryNo: string;
  type: FrontOfficeEnquiryType;
  enquirerName: string;
  contact: string | null;
  assignedToName: string | null;
  status: FrontOfficeEnquiryStatus;
  createdAt: string;
  slaDueAt: string | null;
}

export function EnquiriesManager({
  enquiries,
  canEdit,
}: {
  enquiries: EnquiryListRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const filterType = searchParams.get('type');

  const filteredEnquiries = useMemo(() => {
    if (!filterType) return enquiries;
    return enquiries.filter(e => e.type === filterType);
  }, [enquiries, filterType]);

  const columns = useMemo<ColumnDef<EnquiryListRow, unknown>[]>(
    () => [
      {
        accessorKey: 'enquiryNo',
        header: 'Enquiry No',
        meta: 'Enquiry Number',
        cell: ({ row }) => (
          <div className="font-mono text-sm font-medium">{row.original.enquiryNo}</div>
        ),
      },
      {
        accessorKey: 'enquirerName',
        header: 'Enquirer',
        meta: 'Enquirer',
        cell: ({ row }) => (
          <div>
            <div className="font-medium">{row.original.enquirerName}</div>
            {row.original.contact && (
              <div className="text-xs text-muted-foreground mt-0.5">{row.original.contact}</div>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'type',
        header: 'Type',
        meta: 'Type',
        cell: ({ row }) => (
          <div className="text-sm">
            {ENQUIRY_TYPE_LABELS[row.original.type] ?? row.original.type}
          </div>
        ),
      },
      {
        accessorKey: 'assignedToName',
        header: 'Assigned To',
        meta: 'Assigned To',
        cell: ({ row }) => (
          <div className="text-sm text-muted-foreground">
            {row.original.assignedToName || 'Unassigned'}
          </div>
        ),
      },
      {
        accessorKey: 'slaDueAt',
        header: 'Date / SLA',
        meta: 'Date & SLA',
        cell: ({ row }) => (
          <div className="text-sm tabular-nums">
            <div>{formatDateTime(row.original.createdAt)}</div>
            {row.original.slaDueAt && row.original.status !== 'closed' && row.original.status !== 'resolved' && (
              <div className={`text-xs mt-0.5 ${new Date(row.original.slaDueAt) < new Date() ? 'text-destructive font-medium' : 'text-muted-foreground'}`}>
                SLA: {formatDateTime(row.original.slaDueAt)}
              </div>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => <EnquiryStatusBadge status={row.original.status} />,
      },
    ],
    [],
  );

  return (
    <div className="space-y-4 mt-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-tight">
          {filterType ? `${ENQUIRY_TYPE_LABELS[filterType as keyof typeof ENQUIRY_TYPE_LABELS]} Enquiries` : 'All Enquiries'}
        </h2>
        {canEdit && (
          <div className="flex gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href="/front-office/enquiries">Clear Filter</Link>
            </Button>
            <Button asChild size="sm">
              <Link href={filterType ? `/front-office/enquiries/new?type=${filterType}` : "/front-office/enquiries/new"}>
                <Plus className="mr-2 h-4 w-4" aria-hidden />
                New Enquiry
              </Link>
            </Button>
          </div>
        )}
      </div>

      <DataTable
        columns={columns}
        data={filteredEnquiries}
        searchPlaceholder="Search enquiries by name..."
        onRowClick={(row) => router.push(`/front-office/enquiries/${row.id}`)}
      />
    </div>
  );
}
