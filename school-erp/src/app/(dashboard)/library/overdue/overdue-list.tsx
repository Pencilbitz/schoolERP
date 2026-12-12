'use client';

import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';

import { RotateCw } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { ExportCsvButton } from '@/features/fees/export-csv-button';
import { renewLibraryLoan } from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatCurrency } from '@/lib/format';
import type { LibraryLoanCatalogueRow } from '@/types/database';

export function OverdueList({ loans, canEdit }: { loans: LibraryLoanCatalogueRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function renew(loanId: string, title: string) {
    startTransition(async () => {
      const result = await renewLibraryLoan({ loan_id: loanId });
      toastResult(result, `"${title}" renewed.`);
      if (result.ok) router.refresh();
    });
  }

  const columns = useMemo<ColumnDef<LibraryLoanCatalogueRow, unknown>[]>(
    () => [
      {
        accessorKey: 'book_title',
        header: 'Book',
        meta: 'Book',
        cell: ({ row }) => (
          <Link href={`/library/books/${row.original.book_id}`} className="font-medium hover:underline">
            {row.original.book_title}
          </Link>
        ),
      },
      {
        accessorKey: 'member_name',
        header: 'Member',
        meta: 'Member',
        cell: ({ row }) => (
          <Link href={`/library/members/${row.original.member_id}`} className="hover:underline">
            <p className="truncate">{row.original.member_name ?? 'Unknown'}</p>
            <p className="truncate text-xs text-muted-foreground">{row.original.member_identifier ?? '—'}</p>
          </Link>
        ),
      },
      {
        accessorKey: 'due_date',
        header: 'Due date',
        meta: 'Due date',
      },
      {
        accessorKey: 'overdue_days',
        header: 'Days overdue',
        meta: 'Days overdue',
        cell: ({ row }) => <Badge variant="destructive">{row.original.overdue_days}d</Badge>,
      },
      {
        accessorKey: 'fine_amount',
        header: 'Estimated fine if returned today',
        meta: 'Estimated fine',
        cell: ({ row }) => (
          <span className="tabular-nums text-muted-foreground">{formatCurrency(row.original.fine_amount)}</span>
        ),
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) =>
          canEdit ? (
            <div className="flex justify-end gap-1">
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => renew(row.original.id, row.original.book_title)}
              >
                <RotateCw className="size-3.5" aria-hidden />
                Renew
              </Button>
              <Button asChild size="sm" variant="ghost">
                <Link href="/library/circulation/return">Return</Link>
              </Button>
              <Button asChild size="sm" variant="ghost">
                <Link href="/library/fines">Collect fine</Link>
              </Button>
              <Button asChild size="sm" variant="ghost">
                <Link href={`/library/members/${row.original.member_id}`}>Member</Link>
              </Button>
            </div>
          ) : null,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pending, canEdit],
  );

  return (
    <DataTable
      columns={columns}
      data={loans}
      getRowId={(row) => row.id}
      searchPlaceholder="Search by book or member…"
      emptyTitle="Nothing overdue"
      emptyDescription="Every book out right now is within its due date."
      toolbar={() => (
        <ExportCsvButton
          filename="library-overdue"
          headers={['Book', 'Member', 'Identifier', 'Due date', 'Days overdue', 'Estimated fine']}
          rows={loans.map((loan) => [
            loan.book_title,
            loan.member_name ?? 'Unknown',
            loan.member_identifier ?? '',
            loan.due_date,
            loan.overdue_days,
            loan.fine_amount,
          ])}
        />
      )}
    />
  );
}
