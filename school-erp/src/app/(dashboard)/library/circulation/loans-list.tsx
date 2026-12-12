'use client';

import { Plus, RotateCw, Undo2 } from '@/components/icons';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { renewLibraryLoan } from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import type { LibraryLoanCatalogueRow } from '@/types/database';

const ALL = '__all__';

/**
 * The columns this list draws, and the page reads exactly these.
 *
 * Every row here is serialised into the page for the browser, so each unused
 * column is paid for once per loan — `select('*')` on the view made this the
 * heaviest page in the product (~970 KB of HTML on the bulk-data school), and
 * half of that was fine figures the list never shows. Add a column here and to
 * the page's `select` together. (The list of names lives in the page, not
 * here: a value exported from a 'use client' module reaches a server component
 * as a client reference, not as the string.)
 */
export type CirculationLoan = Pick<
  LibraryLoanCatalogueRow,
  | 'id'
  | 'status'
  | 'book_title'
  | 'accession_number'
  | 'barcode'
  | 'member_name'
  | 'member_identifier'
  | 'due_date'
  | 'is_overdue'
  | 'overdue_days'
  | 'renewal_count'
>;

export function LoansList({ loans }: { loans: CirculationLoan[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState<'all' | 'issued' | 'overdue' | 'returned'>('issued');
  const [pending, startTransition] = useTransition();

  const filtered = useMemo(
    () =>
      loans.filter((loan) => {
        if (filter === 'issued') return loan.status === 'issued';
        if (filter === 'overdue') return loan.is_overdue;
        if (filter === 'returned') return loan.status === 'returned';
        return true;
      }),
    [loans, filter],
  );

  function renew(loanId: string, bookTitle: string) {
    startTransition(async () => {
      const result = await renewLibraryLoan({ loan_id: loanId });
      toastResult(result, `"${bookTitle}" renewed.`);
      if (result.ok) router.refresh();
    });
  }

  const columns = useMemo<ColumnDef<CirculationLoan, unknown>[]>(
    () => [
      {
        accessorKey: 'book_title',
        header: 'Book',
        meta: 'Book',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.book_title}</p>
            <p className="font-mono text-xs text-muted-foreground">
              {row.original.accession_number} · {row.original.barcode}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'member_name',
        header: 'Member',
        meta: 'Member',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate">{row.original.member_name ?? 'Unknown'}</p>
            <p className="truncate text-xs text-muted-foreground">{row.original.member_identifier ?? '—'}</p>
          </div>
        ),
      },
      {
        accessorKey: 'due_date',
        header: 'Due date',
        meta: 'Due date',
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <span className="text-sm">{row.original.due_date}</span>
            {row.original.is_overdue && (
              <Badge variant="destructive">{row.original.overdue_days}d overdue</Badge>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'renewal_count',
        header: 'Renewals',
        meta: 'Renewals',
        cell: ({ row }) => row.original.renewal_count,
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant={row.original.status === 'returned' ? 'secondary' : row.original.is_overdue ? 'destructive' : 'success'}>
            {row.original.status === 'returned' ? 'Returned' : row.original.is_overdue ? 'Overdue' : 'Issued'}
          </Badge>
        ),
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) =>
          row.original.status === 'issued' ? (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => renew(row.original.id, row.original.book_title)}
            >
              <RotateCw className="size-3.5" aria-hidden />
              Renew
            </Button>
          ) : null,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pending],
  );

  return (
    <DataTable
      columns={columns}
      data={filtered}
      getRowId={(row) => row.id}
      searchPlaceholder="Search by book or member…"
      emptyTitle="No loans here"
      emptyDescription="Nothing matches this filter."
      toolbar={() => (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
            <SelectTrigger size="sm" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="issued">Currently out</SelectItem>
              <SelectItem value="overdue">Overdue</SelectItem>
              <SelectItem value="returned">Returned</SelectItem>
              <SelectItem value={ALL}>All</SelectItem>
            </SelectContent>
          </Select>
          <Button asChild size="sm" variant="outline">
            <Link href="/library/circulation/return">
              <Undo2 className="size-4" aria-hidden />
              Return
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/library/circulation/issue">
              <Plus className="size-4" aria-hidden />
              Issue
            </Link>
          </Button>
        </div>
      )}
    />
  );
}
