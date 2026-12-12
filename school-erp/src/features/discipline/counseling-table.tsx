'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';

import { DataTable } from '@/components/shared/data-table';
import { CaseStatusBadge, ReferralTypeBadge } from '@/features/discipline/counseling-status';
import type { CounselingCaseListRow } from '@/features/discipline/counseling-queries';
import { formatDate } from '@/lib/format';

/**
 * The case register.
 *
 * Shaped on `IncidentManager` — same `DataTable`, same monospaced document
 * number, same click-the-row-to-open — with two things deliberately left out.
 *
 * There is no Export button and no `canExport` prop. The incident register has
 * one because a head of discipline genuinely has to hand a term's incidents to
 * a board; a spreadsheet of which children are in counselling is the single
 * most leakable artefact this module could produce, and nobody has asked for
 * it. `export` is a separate grant on this page key, so the day somebody does
 * ask, it can be added without widening anything.
 *
 * There is no "New case" button either: these screens are read-only (0602).
 * Cases are still created by the counsellor's own flow, which is not a screen
 * yet.
 */
export function CounselingCaseTable({ cases }: { cases: CounselingCaseListRow[] }) {
  const router = useRouter();

  const columns = useMemo<ColumnDef<CounselingCaseListRow, unknown>[]>(
    () => [
      {
        accessorKey: 'caseNo',
        header: 'Case',
        meta: 'Case',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.caseNo}</span>,
      },
      {
        id: 'student',
        header: 'Student',
        meta: 'Student',
        /*
         * `accessorFn` returns the same string the cell prints, including the
         * withheld case: the table's search box filters on the accessor, and a
         * column that searches a name it is not showing would let somebody type
         * a child's name and watch the list narrow to their case — which is the
         * disclosure the grant exists to prevent.
         */
        accessorFn: (row) => row.studentName ?? 'Name withheld',
        cell: ({ row }) => (
          <div className="min-w-0">
            {row.original.studentName ? (
              <>
                <p className="truncate text-sm font-medium">{row.original.studentName}</p>
                {row.original.classSection && (
                  <p className="truncate text-xs text-muted-foreground">
                    {row.original.classSection}
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="truncate text-sm font-medium text-muted-foreground">Name withheld</p>
                <p className="truncate text-xs text-muted-foreground">
                  Needs the Students grant
                </p>
              </>
            )}
          </div>
        ),
      },
      {
        id: 'counsellor',
        header: 'Counsellor',
        meta: 'Counsellor',
        accessorFn: (row) => row.counsellorName ?? 'Unassigned',
        cell: ({ row }) =>
          row.original.counsellorName ?? (
            <span className="text-muted-foreground">Unassigned</span>
          ),
      },
      {
        accessorKey: 'referralType',
        header: 'How it started',
        meta: 'How it started',
        cell: ({ row }) => <ReferralTypeBadge referralType={row.original.referralType} />,
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => <CaseStatusBadge status={row.original.status} />,
      },
      {
        accessorKey: 'openedAt',
        header: 'Opened',
        meta: 'Opened',
        cell: ({ row }) => (
          <span className="text-sm tabular-nums">{formatDate(row.original.openedAt)}</span>
        ),
      },
      {
        accessorKey: 'closedAt',
        header: 'Closed',
        meta: 'Closed',
        cell: ({ row }) => (
          <span className="text-sm tabular-nums text-muted-foreground">
            {row.original.closedAt ? formatDate(row.original.closedAt) : '—'}
          </span>
        ),
      },
      {
        accessorKey: 'sessions',
        header: 'Sessions',
        meta: 'Sessions',
        cell: ({ row }) => (
          <span className="text-sm tabular-nums">{row.original.sessions}</span>
        ),
      },
      {
        id: 'followUps',
        header: 'Follow-ups',
        meta: 'Follow-ups',
        // Sorts on what is OUTSTANDING, not on the total: "three follow-ups, one
        // still open" and "three follow-ups, all done" are the same number in a
        // column somebody is sorting to find the work.
        accessorFn: (row) => row.openFollowUps,
        cell: ({ row }) => (
          <span className="text-sm tabular-nums">
            {row.original.followUps === 0 ? (
              '—'
            ) : (
              <>
                {row.original.followUps}
                {row.original.openFollowUps > 0 && (
                  <span className="ml-1.5 text-xs font-medium text-warning-foreground">
                    {row.original.openFollowUps} open
                  </span>
                )}
              </>
            )}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <DataTable
      columns={columns}
      data={cases}
      getRowId={(row) => row.id}
      searchPlaceholder="Search cases…"
      emptyTitle="No counselling cases found"
      emptyDescription="No case on this school matches these filters. Cases are opened by a counsellor, not from this screen."
      onRowClick={(row) => router.push(`/discipline/counseling/${row.id}`)}
    />
  );
}
