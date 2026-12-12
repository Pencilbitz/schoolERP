'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  archiveBankAccount,
  createBankAccount,
  restoreBankAccount,
  updateBankAccount,
} from '@/features/fees/actions';
import { bankAccountSchema, type BankAccountInput } from '@/features/fees/schema';
import type { BankAccountRow } from '@/types/database';

const FIELDS: ManagedField<BankAccountInput>[] = [
  { name: 'name', label: 'Account name', placeholder: 'School Current Account', required: true },
  { name: 'account_number', label: 'Account number', wide: false },
  { name: 'ifsc', label: 'IFSC', wide: false },
  { name: 'branch', label: 'Branch' },
  {
    name: 'is_default',
    label: 'Default account',
    type: 'switch',
    description: 'Pre-selected when collecting a fee.',
  },
  { name: 'is_active', label: 'Active', type: 'switch' },
];

export function BankingManager({
  accounts,
  canEdit,
}: {
  accounts: BankAccountRow[];
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<BankAccountRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Account',
        meta: 'Account',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.branch ?? 'No branch recorded'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'account_number',
        header: 'Number',
        meta: 'Number',
        cell: ({ row }) => (
          <span className="font-mono text-sm">{row.original.account_number ?? '—'}</span>
        ),
      },
      {
        accessorKey: 'ifsc',
        header: 'IFSC',
        meta: 'IFSC',
        cell: ({ row }) => (
          <span className="font-mono text-sm text-muted-foreground">{row.original.ifsc ?? '—'}</span>
        ),
      },
      {
        id: 'flags',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.is_default && <Badge>Default</Badge>}
            {!row.original.is_active && <Badge variant="outline">Inactive</Badge>}
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <RecordManager
      records={accounts}
      columns={columns}
      fields={FIELDS}
      schema={bankAccountSchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        account_number: record?.account_number ?? '',
        ifsc: record?.ifsc ?? '',
        branch: record?.branch ?? '',
        is_default: record?.is_default ?? false,
        is_active: record?.is_active ?? true,
      })}
      onCreate={createBankAccount}
      onUpdate={updateBankAccount}
      onArchive={archiveBankAccount}
      onRestore={restoreBankAccount}
      isArchived={(row) => row.archived_at !== null}
      describeRecord={(record) => `“${record.name}”`}
      labels={{
        singular: 'bank account',
        plural: 'bank accounts',
        emptyDescription: 'Add the accounts your school banks fee collections into.',
      }}
      canEdit={canEdit}
    />
  );
}
