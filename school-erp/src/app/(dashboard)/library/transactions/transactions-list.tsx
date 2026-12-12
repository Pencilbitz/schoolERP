'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { DataTable } from '@/components/shared/data-table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ExportCsvButton } from '@/features/fees/export-csv-button';
import { formatCurrency } from '@/lib/format';
import type { LibraryTransactionCatalogueRow, LibraryTransactionType } from '@/types/database';

const ALL = '__all__';

const TYPE_LABELS: Record<LibraryTransactionType, string> = {
  issue: 'Issue',
  return: 'Return',
  renewal: 'Renewal',
  reservation: 'Reservation',
  fine: 'Fine',
  fine_payment: 'Fine payment',
  lost: 'Lost',
  damaged: 'Damaged',
  transfer: 'Transfer',
  stock_adjustment: 'Stock adjustment',
  acquisition: 'Acquisition',
};

const TYPE_TONE: Partial<Record<LibraryTransactionType, 'success' | 'destructive' | 'info' | 'secondary'>> = {
  issue: 'info',
  return: 'success',
  renewal: 'secondary',
  reservation: 'secondary',
  fine_payment: 'success',
  lost: 'destructive',
  damaged: 'destructive',
  acquisition: 'info',
};

export function TransactionsList({ transactions }: { transactions: LibraryTransactionCatalogueRow[] }) {
  const [type, setType] = useState<LibraryTransactionType | typeof ALL>(ALL);
  const [member, setMember] = useState<string>(ALL);
  const [performer, setPerformer] = useState<string>(ALL);

  const members = useMemo(
    () => [...new Set(transactions.map((t) => t.member_name).filter(Boolean))].sort() as string[],
    [transactions],
  );
  const performers = useMemo(
    () => [...new Set(transactions.map((t) => t.performed_by_name).filter(Boolean))].sort() as string[],
    [transactions],
  );

  const filtered = useMemo(
    () =>
      transactions.filter((t) => {
        if (type !== ALL && t.transaction_type !== type) return false;
        if (member !== ALL && t.member_name !== member) return false;
        if (performer !== ALL && t.performed_by_name !== performer) return false;
        return true;
      }),
    [transactions, type, member, performer],
  );

  const columns = useMemo<ColumnDef<LibraryTransactionCatalogueRow, unknown>[]>(
    () => [
      {
        accessorKey: 'occurred_at',
        header: 'When',
        meta: 'When',
        cell: ({ row }) => (
          <span className="text-sm tabular-nums">{new Date(row.original.occurred_at).toLocaleString()}</span>
        ),
      },
      {
        accessorKey: 'transaction_no',
        header: 'Transaction no.',
        meta: 'Transaction no.',
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.transaction_no}</span>,
      },
      {
        id: 'transaction_type',
        header: 'Type',
        meta: 'Type',
        cell: ({ row }) => (
          <Badge variant={TYPE_TONE[row.original.transaction_type] ?? 'outline'}>
            {TYPE_LABELS[row.original.transaction_type]}
          </Badge>
        ),
      },
      {
        accessorKey: 'book_title',
        header: 'Book',
        meta: 'Book',
        cell: ({ row }) => <span className="truncate">{row.original.book_title ?? '—'}</span>,
      },
      {
        accessorKey: 'member_name',
        header: 'Member',
        meta: 'Member',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate">{row.original.member_name ?? '—'}</p>
            <p className="truncate text-xs text-muted-foreground">{row.original.member_identifier ?? ''}</p>
          </div>
        ),
      },
      {
        accessorKey: 'amount',
        header: 'Amount',
        meta: 'Amount',
        cell: ({ row }) =>
          row.original.amount !== null ? (
            <span className="tabular-nums">{formatCurrency(row.original.amount)}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        accessorKey: 'performed_by_name',
        header: 'By',
        meta: 'By',
        cell: ({ row }) => <span className="text-sm text-muted-foreground">{row.original.performed_by_name ?? '—'}</span>,
      },
    ],
    [],
  );

  return (
    <DataTable
      columns={columns}
      data={filtered}
      getRowId={(row) => row.id}
      searchPlaceholder="Search by book, member or transaction no…"
      emptyTitle="No transactions"
      emptyDescription="Nothing happened in this range, or nothing matches this filter."
      toolbar={() => (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={type} onValueChange={(v) => setType(v as typeof type)}>
            <SelectTrigger size="sm" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Every type</SelectItem>
              {(Object.keys(TYPE_LABELS) as LibraryTransactionType[]).map((t) => (
                <SelectItem key={t} value={t}>
                  {TYPE_LABELS[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {members.length > 0 && (
            <Select value={member} onValueChange={setMember}>
              <SelectTrigger size="sm" className="w-44">
                <SelectValue placeholder="Member" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Every member</SelectItem>
                {members.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {performers.length > 0 && (
            <Select value={performer} onValueChange={setPerformer}>
              <SelectTrigger size="sm" className="w-40">
                <SelectValue placeholder="By" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Anyone</SelectItem>
                {performers.map((p) => (
                  <SelectItem key={p} value={p}>
                    {p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <ExportCsvButton
            filename="library-transactions"
            headers={['When', 'Transaction no.', 'Type', 'Book', 'Member', 'Identifier', 'Amount', 'By']}
            rows={filtered.map((t) => [
              t.occurred_at,
              t.transaction_no,
              TYPE_LABELS[t.transaction_type],
              t.book_title ?? '',
              t.member_name ?? '',
              t.member_identifier ?? '',
              t.amount,
              t.performed_by_name ?? '',
            ])}
          />
        </div>
      )}
    />
  );
}
