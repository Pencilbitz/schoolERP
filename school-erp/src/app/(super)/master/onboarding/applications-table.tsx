'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';

import { Building2, FileText, Paperclip } from '@/components/icons';
import {
  FilterBar,
  ResultCount,
  SavedViews,
  SortSelect,
  useListQuery,
  type FilterDef,
  type SavedView,
} from '@/components/console/list-filters';
import { StatusPill } from '@/components/console/status-pill';
import { DataTable } from '@/components/shared/data-table';
import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABELS,
  STEP_LABELS,
  type ApplicationRow,
  type OnboardingStep,
} from '@/features/platform/onboarding/types';
import { formatDate, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The pipeline, as a list.
 *
 * The column that matters is "Waiting for" — not the status. A status says
 * what state a row is in; the step says whose move it is, which is the only
 * question somebody scanning this list is asking. The two differ constantly:
 * an application can be `approved` and still be waiting on a purchase order,
 * on an approval of that order, or on a code being created, and all three look
 * identical if you only draw the status.
 */

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'school', label: 'School A–Z' },
  { value: 'students', label: 'Most students' },
];

const SAVED_VIEWS: SavedView[] = [
  { key: 'all', label: 'All', params: {} },
  {
    key: 'my_queue',
    label: 'Needs a decision',
    params: { step: 'await_application_approval' },
    description: 'Submitted, waiting for someone to approve the details',
  },
  {
    key: 'po_queue',
    label: 'Orders to approve',
    params: { step: 'await_purchase_order_approval' },
    description: 'The price has been signed and sent for approval',
  },
  {
    key: 'ready',
    label: 'Ready to create',
    params: { step: 'create_tenant' },
    description: 'Both approvals are in, but the school has not been created yet',
  },
  { key: 'live', label: 'Live', params: { step: 'live' } },
  { key: 'drafts', label: 'Drafts', params: { status: 'draft' } },
];

/** The steps that are somebody's move, drawn in the colour of urgency. */
const STEP_TONE: Record<OnboardingStep, string> = {
  complete_details: 'text-muted-foreground',
  await_application_approval: 'text-warning-strong',
  raise_purchase_order: 'text-info-strong',
  await_purchase_order_approval: 'text-warning-strong',
  create_tenant: 'text-info-strong',
  live: 'text-success-strong',
  rejected: 'text-destructive',
  closed: 'text-muted-foreground',
};

export function ApplicationsTable({
  rows,
  totalCount,
}: {
  rows: ApplicationRow[];
  totalCount: number;
}) {
  const router = useRouter();
  const { get, set } = useListQuery();

  const filters: FilterDef[] = [
    {
      key: 'status',
      label: 'Status',
      allLabel: 'Any status',
      options: APPLICATION_STATUSES.map((status) => ({
        value: status,
        label: APPLICATION_STATUS_LABELS[status],
      })),
    },
    {
      key: 'step',
      label: 'Waiting for',
      allLabel: 'Any stage',
      options: (Object.keys(STEP_LABELS) as OnboardingStep[]).map((step) => ({
        value: step,
        label: STEP_LABELS[step],
      })),
    },
  ];

  const columns = useMemo<ColumnDef<ApplicationRow, unknown>[]>(
    () => [
      {
        accessorKey: 'schoolName',
        header: 'School',
        meta: 'School',
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              {row.original.schoolId ? (
                <Building2 className="size-4" aria-hidden />
              ) : (
                <FileText className="size-4" aria-hidden />
              )}
            </span>
            <div className="min-w-0">
              <p className="truncate font-medium">{row.original.schoolName}</p>
              <p className="truncate text-xs text-muted-foreground">
                {/*
                  The code it will have, or the code it has. A proposed code is
                  shown in brackets so nobody reads it as a live tenant — the
                  difference is the entire point of this module.
                */}
                {row.original.schoolCode
                  ? row.original.schoolCode
                  : row.original.proposedCode
                    ? `(${row.original.proposedCode})`
                    : '—'}
                {row.original.city ? ` · ${row.original.city}` : ''}
              </p>
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'reference',
        header: 'Reference',
        meta: 'Reference',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium tabular-nums">{row.original.reference ?? '—'}</p>
            <p className="truncate text-xs text-muted-foreground tabular-nums">
              {row.original.purchaseOrderNumber ?? 'No purchase order'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => (
          <StatusPill
            status={row.original.status}
            label={APPLICATION_STATUS_LABELS[row.original.status]}
            size="sm"
          />
        ),
      },
      {
        accessorKey: 'nextStep',
        header: 'Waiting for',
        meta: 'Waiting for',
        cell: ({ row }) => (
          <span className={cn('text-xs font-medium', STEP_TONE[row.original.nextStep])}>
            {STEP_LABELS[row.original.nextStep]}
          </span>
        ),
      },
      {
        accessorKey: 'expectedStudents',
        header: 'Students',
        meta: 'Students',
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.expectedStudents === null
              ? '—'
              : formatNumber(row.original.expectedStudents)}
          </span>
        ),
      },
      {
        accessorKey: 'documentCount',
        header: 'Docs',
        meta: 'Docs',
        cell: ({ row }) => (
          <span
            className={cn(
              'inline-flex items-center gap-1 tabular-nums',
              row.original.documentCount === 0 && 'text-muted-foreground',
            )}
          >
            <Paperclip className="size-3.5" aria-hidden />
            {row.original.documentCount}
          </span>
        ),
      },
      {
        accessorKey: 'createdAt',
        header: 'Started',
        meta: 'Started',
        cell: ({ row }) => (
          <span className="text-muted-foreground">{formatDate(row.original.createdAt)}</span>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SavedViews views={SAVED_VIEWS} />
      </div>

      <FilterBar filters={filters} searchPlaceholder="Search school, code, reference or contact…" />

      <DataTable
        toolbar={() => (
          <>
            <ResultCount shown={rows.length} total={totalCount} noun="applications" />
            <SortSelect
              value={get('sort') || 'newest'}
              onChange={(value) => set('sort', value)}
              options={SORT_OPTIONS}
            />
          </>
        )}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        onRowClick={(row) => router.push(`/master/onboarding/${row.id}`)}
        emptyTitle={totalCount === 0 ? 'No school applications yet' : 'Nothing matches these filters'}
        emptyDescription={
          totalCount === 0
            ? 'Every school starts here: key its details, attach its papers, and send it for approval.'
            : 'Try clearing a filter or widening the search.'
        }
      />
    </div>
  );
}


