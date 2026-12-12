'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { createDriver, deleteDriver, updateDriver } from '@/features/transport/actions';
import { driverSchema, type DriverInput } from '@/features/transport/schema';
import { formatDate } from '@/lib/format';
import type { TransportDriverRow } from '@/types/database';

export interface DriverListRow extends TransportDriverRow {
  /** Resolved from `staff` — a driver is an employee, not a second list. */
  staffName: string;
  staffPhone: string | null;
  employeeNo: string | null;
}

/**
 * The people who drive, and the second adult who rides with them.
 *
 * ── Why this list has no name field ───────────────────────────────────────
 * A driver is a member of staff. Their name, phone, address and exit date live
 * on the staff record, and a second copy would go stale the day somebody
 * leaves. What is added here is the licence — the one fact `staff` does not
 * hold and the one a school is asked for after an accident.
 */
export function DriversManager({
  drivers,
  staffOptions,
  canEdit,
}: {
  drivers: DriverListRow[];
  staffOptions: { label: string; value: string }[];
  canEdit: boolean;
}) {
  const fields = useMemo<ManagedField<DriverInput>[]>(
    () => [
      {
        name: 'staff_id',
        label: 'Member of staff',
        type: 'select',
        options: staffOptions,
        required: true,
        description: 'The name and phone come from their staff record, so there is one copy.',
        wide: true,
      },
      { name: 'licence_no', label: 'Licence number', required: true },
      { name: 'licence_expiry', label: 'Licence valid till', type: 'date' },
      {
        name: 'is_attendant',
        label: 'Rides as attendant',
        type: 'switch',
        description: 'The second adult, rather than the driver.',
      },
      { name: 'is_active', label: 'Available', type: 'switch' },
    ],
    [staffOptions],
  );

  const columns = useMemo<ColumnDef<DriverListRow, unknown>[]>(
    () => [
      {
        id: 'person',
        header: 'Person',
        meta: 'Person',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.staffName}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[row.original.employeeNo, row.original.staffPhone].filter(Boolean).join(' · ') ||
                'No phone on file'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'licence_no',
        header: 'Licence',
        meta: 'Licence',
        cell: ({ row }) => (
          <span className="font-mono text-sm">{row.original.licence_no}</span>
        ),
      },
      {
        accessorKey: 'licence_expiry',
        header: 'Valid till',
        meta: 'Valid till',
        cell: ({ row }) => {
          const value = row.original.licence_expiry;
          if (!value) return <span className="text-muted-foreground">Not recorded</span>;
          const lapsed = new Date(value).getTime() < Date.now();
          return (
            <span className={lapsed ? 'text-destructive' : undefined}>
              {formatDate(value)}
              {lapsed && ' · lapsed'}
            </span>
          );
        },
      },
      {
        accessorKey: 'is_attendant',
        header: 'Role',
        meta: 'Role',
        cell: ({ row }) => (
          <Badge variant="outline">{row.original.is_attendant ? 'Attendant' : 'Driver'}</Badge>
        ),
      },
      {
        accessorKey: 'is_active',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) =>
          row.original.is_active ? (
            <Badge variant="secondary">Available</Badge>
          ) : (
            <Badge variant="outline">Not available</Badge>
          ),
      },
    ],
    [],
  );

  return (
    <RecordManager
      records={drivers}
      columns={columns}
      fields={fields}
      schema={driverSchema}
      toDefaults={(record) => ({
        staff_id: record?.staff_id ?? '',
        licence_no: record?.licence_no ?? '',
        licence_expiry: record?.licence_expiry ?? '',
        is_attendant: record?.is_attendant ?? false,
        is_active: record?.is_active ?? true,
      })}
      onCreate={createDriver}
      onUpdate={updateDriver}
      onDelete={deleteDriver}
      describeRecord={(record) => `“${record.staffName}”`}
      labels={{
        singular: 'driver',
        plural: 'drivers and attendants',
        emptyDescription:
          'Staff who drive, and the second adult who rides with them. Their details come from the staff record; the licence is added here.',
      }}
      canEdit={canEdit}
    />
  );
}
