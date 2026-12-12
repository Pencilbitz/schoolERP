'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  archiveLibraryMembershipType,
  createLibraryMembershipType,
  restoreLibraryMembershipType,
  updateLibraryMembershipType,
} from '@/features/library/actions';
import {
  libraryMembershipTypeSchema,
  type LibraryMembershipTypeInput,
} from '@/features/library/schema';
import type { LibraryMembershipTypeRow } from '@/types/database';

const FIELDS: ManagedField<LibraryMembershipTypeInput>[] = [
  { name: 'name', label: 'Membership type', placeholder: 'Student', required: true, wide: true },
  { name: 'max_books', label: 'Max books', type: 'number', min: 0 },
  { name: 'loan_period_days', label: 'Loan period (days)', type: 'number', min: 1 },
  { name: 'max_renewals', label: 'Max renewals', type: 'number', min: 0 },
  {
    name: 'renewal_allowed',
    label: 'Renewal allowed',
    type: 'switch',
  },
  {
    name: 'reservation_allowed',
    label: 'Reservation allowed',
    type: 'switch',
  },
  {
    name: 'fine_applicable',
    label: 'Fine applicable',
    type: 'switch',
  },
  {
    name: 'overdue_restriction',
    label: 'Block issue on overdue',
    type: 'switch',
    description: 'Refuse a new issue while this member holds an overdue book.',
  },
  {
    name: 'status',
    label: 'Status',
    type: 'select',
    options: [
      { value: 'active', label: 'Active' },
      { value: 'inactive', label: 'Inactive' },
    ],
  },
];

export function MembershipTypesManager({
  types,
  canEdit,
}: {
  types: LibraryMembershipTypeRow[];
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<LibraryMembershipTypeRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Membership type',
        meta: 'Membership type',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        id: 'limits',
        header: 'Limits',
        meta: 'Limits',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {row.original.max_books} books · {row.original.loan_period_days} days ·{' '}
            {row.original.max_renewals} renewals
          </span>
        ),
      },
      {
        id: 'flags',
        header: 'Rules',
        meta: 'Rules',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {!row.original.renewal_allowed && <Badge variant="outline">No renewal</Badge>}
            {!row.original.reservation_allowed && <Badge variant="outline">No reservation</Badge>}
            {!row.original.fine_applicable && <Badge variant="outline">No fine</Badge>}
            {row.original.status === 'inactive' && <Badge variant="outline">Inactive</Badge>}
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <RecordManager
      records={types}
      columns={columns}
      fields={FIELDS}
      schema={libraryMembershipTypeSchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        max_books: record?.max_books ?? 2,
        loan_period_days: record?.loan_period_days ?? 14,
        renewal_allowed: record?.renewal_allowed ?? true,
        max_renewals: record?.max_renewals ?? 1,
        reservation_allowed: record?.reservation_allowed ?? true,
        fine_applicable: record?.fine_applicable ?? true,
        overdue_restriction: record?.overdue_restriction ?? true,
        status: record?.status ?? 'active',
      })}
      onCreate={createLibraryMembershipType}
      onUpdate={updateLibraryMembershipType}
      onArchive={archiveLibraryMembershipType}
      onRestore={restoreLibraryMembershipType}
      isArchived={(row) => row.archived_at !== null}
      describeRecord={(record) => `"${record.name}"`}
      labels={{
        singular: 'membership type',
        plural: 'membership types',
        emptyDescription: 'Add a membership type for each category of member — Student, Teacher, Staff.',
      }}
      canEdit={canEdit}
    />
  );
}
