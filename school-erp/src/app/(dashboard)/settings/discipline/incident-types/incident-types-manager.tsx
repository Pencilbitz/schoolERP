'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { Badge } from '@/components/ui/badge';
import {
  createIncidentType,
  deactivateIncidentType,
  reactivateIncidentType,
  updateIncidentType,
} from '@/features/discipline/actions';
import { incidentTypeSchema, type IncidentTypeInput } from '@/features/discipline/schema';
import type { DisciplineIncidentTypeRow } from '@/types/database';

const FIELDS: ManagedField<IncidentTypeInput>[] = [
  { name: 'name', label: 'Incident type', placeholder: 'Bullying', required: true, wide: true },
  {
    name: 'description',
    label: 'Description',
    type: 'textarea',
    placeholder: 'What belongs in this category, so two teachers file the same thing the same way.',
    wide: true,
  },
];

export function IncidentTypesManager({
  types,
  canEdit,
}: {
  types: DisciplineIncidentTypeRow[];
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<DisciplineIncidentTypeRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Incident type',
        meta: 'Incident type',
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        accessorKey: 'description',
        header: 'Description',
        meta: 'Description',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.description ?? '—'}</span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant={row.original.is_active ? 'default' : 'outline'}>
            {row.original.is_active ? 'In use' : 'Retired'}
          </Badge>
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
      schema={incidentTypeSchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        description: record?.description ?? '',
      })}
      onCreate={createIncidentType}
      onUpdate={(id, values) => updateIncidentType({ ...values, id })}
      onArchive={(id) => deactivateIncidentType({ id })}
      onRestore={(id) => reactivateIncidentType({ id })}
      isArchived={(record) => !record.is_active}
      describeRecord={(record) => `"${record.name}"`}
      labels={{
        singular: 'incident type',
        plural: 'incident types',
        emptyDescription:
          'Add the categories an incident is filed under — Bullying, Disruption, Fighting, Property Damage…',
        dialogDescription: 'Teachers pick from this list when reporting an incident.',
      }}
      canEdit={canEdit}
    />
  );
}
