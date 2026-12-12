'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Plus } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';

import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { ExportButtons } from '@/features/discipline/export-buttons';
import { IncidentStatusBadge, SeverityBadge } from '@/features/discipline/status';
import { INCIDENT_STATUS_LABELS, SEVERITY_LABELS } from '@/features/discipline/schema';
import type { IncidentListRow, ReportColumn } from '@/features/discipline/report-shape';
import { formatDateTime } from '@/lib/format';

export type { IncidentListRow };

/** The register's columns, in the order the export writes them. */
const EXPORT_COLUMNS: ReportColumn[] = [
  { key: 'incidentNo', label: 'Incident' },
  { key: 'students', label: 'Student(s)' },
  { key: 'classSection', label: 'Class/Section' },
  { key: 'typeName', label: 'Type' },
  { key: 'severity', label: 'Severity' },
  { key: 'occurredAt', label: 'Date & Time', format: 'date' },
  { key: 'location', label: 'Location' },
  { key: 'reportedByName', label: 'Reported By' },
  { key: 'status', label: 'Status' },
];

export function IncidentManager({
  incidents,
  canEdit,
  canExport,
  schoolName,
  title,
  subtitle,
  filenameBase,
  caveats,
}: {
  incidents: IncidentListRow[];
  canEdit: boolean;
  /** Export is its own permission — a reviewer may read the queue and not take it out of the building. */
  canExport: boolean;
  schoolName: string;
  title: string;
  subtitle?: string;
  filenameBase: string;
  caveats?: string[];
}) {
  const router = useRouter();

  // Severity and status go out as their labels, not their database keys: a
  // parent reading the PDF should not have to know what `pending_approval` is.
  const exportRows = useMemo(
    () =>
      incidents.map((row) => ({
        incidentNo: row.incidentNo,
        students: row.studentNames.join('; '),
        classSection: row.classSection,
        typeName: row.typeName,
        severity: SEVERITY_LABELS[row.severity],
        occurredAt: row.occurredAt,
        location: row.location,
        reportedByName: row.reportedByName,
        status: INCIDENT_STATUS_LABELS[row.status],
      })),
    [incidents],
  );

  const columns = useMemo<ColumnDef<IncidentListRow, unknown>[]>(
    () => [
      {
        accessorKey: 'incidentNo',
        header: 'Incident',
        meta: 'Incident',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.incidentNo}</span>,
      },
      {
        id: 'student',
        header: 'Student(s)',
        meta: 'Student(s)',
        accessorFn: (row) => row.studentNames.join(', '),
        cell: ({ row }) => {
          const [first, ...rest] = row.original.studentNames;
          return (
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{first ?? '—'}</p>
              {rest.length > 0 && (
                <p className="truncate text-xs text-muted-foreground">+{rest.length} more</p>
              )}
            </div>
          );
        },
      },
      { accessorKey: 'classSection', header: 'Class/Section', meta: 'Class/Section' },
      { accessorKey: 'typeName', header: 'Type', meta: 'Type' },
      {
        accessorKey: 'severity',
        header: 'Severity',
        meta: 'Severity',
        cell: ({ row }) => <SeverityBadge severity={row.original.severity} />,
      },
      {
        accessorKey: 'occurredAt',
        header: 'Date & Time',
        meta: 'Date & Time',
        cell: ({ row }) => (
          <span className="text-sm tabular-nums">{formatDateTime(row.original.occurredAt)}</span>
        ),
      },
      { accessorKey: 'location', header: 'Location', meta: 'Location', cell: ({ row }) => row.original.location ?? '—' },
      { accessorKey: 'reportedByName', header: 'Reported By', meta: 'Reported By' },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => <IncidentStatusBadge status={row.original.status} />,
      },
    ],
    [],
  );

  const reportButton = canEdit ? (
    <Button asChild size="sm">
      <Link href="/discipline/incidents/new">
        <Plus className="size-4" aria-hidden />
        Report Incident
      </Link>
    </Button>
  ) : undefined;

  return (
    <DataTable
      columns={columns}
      data={incidents}
      getRowId={(row) => row.id}
      searchPlaceholder="Search incidents…"
      emptyTitle="No incidents found"
      emptyDescription="There are no incidents matching your filters."
      emptyAction={reportButton}
      toolbar={() => (
        <div className="flex flex-wrap items-center gap-2">
          {reportButton}
          {canExport && (
            <ExportButtons
              payload={{
                title,
                subtitle: subtitle ?? `${incidents.length} incident(s)`,
                columns: EXPORT_COLUMNS,
                rows: exportRows,
                caveats,
                filenameBase,
                schoolName,
              }}
            />
          )}
        </div>
      )}
      onRowClick={(row) => router.push(`/discipline/incidents/${row.id}`)}
    />
  );
}
