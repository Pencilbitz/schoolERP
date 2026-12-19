'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Lock } from '@/components/icon-set';
import { useMemo } from 'react';

import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  archiveStaffStatusType,
  archiveStudentStatusType,
  createStaffStatusType,
  createStudentStatusType,
  restoreStaffStatusType,
  restoreStudentStatusType,
  updateStaffStatusType,
  updateStudentStatusType,
} from '@/features/attendance/status-type-actions';
import {
  staffStatusTypeSchema,
  studentStatusTypeSchema,
  type StudentStatusTypeInput,
} from '@/features/attendance/schema';
import {
  ATTENDANCE_VALUES,
  BUILT_IN_STATUSES,
  COUNTS_AS_FOR,
  COUNTS_AS_LABEL,
  valueLabel,
  type StatusAudience,
} from '@/features/attendance/status-types';
import { MARK_TONE, type MarkTone } from '@/features/attendance/mark-ui';
import { cn } from '@/lib/utils';
import type { AttendanceStatusTypeRow } from '@/types/database';

/**
 * The school's own attendance statuses, for one register — 0627.
 *
 * Shared by the student and staff pages, which differ only in which list they
 * edit and what a status there may count as.
 */

const ACTIONS = {
  student: {
    create: createStudentStatusType,
    update: updateStudentStatusType,
    archive: archiveStudentStatusType,
    restore: restoreStudentStatusType,
  },
  staff: {
    create: createStaffStatusType,
    update: updateStaffStatusType,
    archive: archiveStaffStatusType,
    restore: restoreStaffStatusType,
  },
} as const;

/** The tone dot and word for a counts-as value. */
function CountsAs({ status }: { status: string }) {
  const tone = MARK_TONE[status as MarkTone];
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span className={cn('size-2 shrink-0 rounded-full', tone?.dot)} aria-hidden />
      {COUNTS_AS_LABEL[status] ?? tone?.label ?? status}
    </span>
  );
}

/**
 * The statuses the register already has, shown above the school's own.
 *
 * Without them the page reads as though the register had no statuses at all
 * until somebody adds one — and "what does a custom one count as" has no
 * answer if the reader cannot see what the choices mean.
 */
function BuiltIn({ audience }: { audience: StatusAudience }) {
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2">
          <Lock className="size-3.5 text-muted-foreground" aria-hidden />
          <h2 className="text-sm font-semibold">Built in</h2>
          <span className="text-xs text-muted-foreground">
            Always available. Every status you add counts as one of these in reports, percentages
            {audience === 'staff' ? ' and payroll' : ' and parent alerts'}.
          </span>
        </div>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
          {BUILT_IN_STATUSES[audience].map((status) => (
            <li
              key={status.status}
              className="flex items-start gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2"
            >
              <span
                className={cn(
                  'mt-0.5 rounded px-1.5 py-0.5 text-[0.65rem] font-semibold',
                  MARK_TONE[status.status as MarkTone].chip,
                )}
              >
                {status.code}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{status.label}</span>
                <span className="block text-xs text-muted-foreground">{status.meaning}</span>
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function StatusTypesManager({
  audience,
  types,
  canEdit,
}: {
  audience: StatusAudience;
  types: AttendanceStatusTypeRow[];
  canEdit: boolean;
}) {
  const actions = ACTIONS[audience];
  // Same fields either way; the staff list only narrows `counts_as`.
  const schema = (
    audience === 'student' ? studentStatusTypeSchema : staffStatusTypeSchema
  ) as typeof studentStatusTypeSchema;

  const fields = useMemo<ManagedField<StudentStatusTypeInput>[]>(
    () => [
      {
        name: 'name',
        label: 'Status name',
        placeholder: audience === 'student' ? 'On Duty' : 'Permission',
        required: true,
        wide: true,
      },
      {
        name: 'code',
        label: 'Short code',
        placeholder: audience === 'student' ? 'OD' : 'PR',
        description: 'Up to four letters. Printed in the register cell.',
        required: true,
        wide: false,
      },
      {
        name: 'counts_as',
        label: 'Counts as',
        type: 'select',
        required: true,
        wide: false,
        description: 'What reports and percentages treat it as. Absent and Leave are worth 0% of a day.',
        options: COUNTS_AS_FOR[audience].map((value) => ({
          value,
          label: COUNTS_AS_LABEL[value],
        })),
      },
      {
        name: 'attendance_value',
        label: 'Attendance value',
        type: 'select',
        required: true,
        wide: true,
        description:
          'How much of a present day it is worth in every percentage' +
          (audience === 'staff' ? ' and in payroll' : '') +
          '. Fixed once the status has been used.',
        options: ATTENDANCE_VALUES.map((option) => ({
          value: String(option.value),
          label: option.label,
        })),
        // Absent and Leave are worth 0% whatever is picked (the server stores
        // 0 for them), so offering "100% — a full day present" there was a
        // choice that did nothing and read as the opposite of the truth.
        hidden: (values) => values.counts_as !== 'present' && values.counts_as !== 'late',
      },
      {
        name: 'description',
        label: 'When to use it',
        type: 'textarea',
        placeholder:
          audience === 'student'
            ? 'Representing the school at a competition or event, with the class teacher’s knowledge.'
            : 'Out for under two hours with the principal’s permission.',
        wide: true,
      },
    ],
    [audience],
  );

  const columns = useMemo<ColumnDef<AttendanceStatusTypeRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => (
          <span className="flex items-center gap-2">
            <span
              className={cn(
                'rounded px-1.5 py-0.5 text-[0.65rem] font-semibold',
                MARK_TONE[row.original.counts_as as MarkTone]?.chip,
              )}
            >
              {row.original.code}
            </span>
            <span className="font-medium">{row.original.name}</span>
          </span>
        ),
      },
      {
        accessorKey: 'counts_as',
        header: 'Counts as',
        meta: 'Counts as',
        cell: ({ row }) => <CountsAs status={row.original.counts_as} />,
      },
      {
        accessorKey: 'attendance_value',
        header: 'Day value',
        meta: 'Day value',
        cell: ({ row }) => {
          const value = Number(row.original.attendance_value);
          const counts = row.original.counts_as === 'present' || row.original.counts_as === 'late';
          return (
            <span
              className={cn(
                'text-sm tabular-nums',
                counts && value < 1 ? 'font-medium text-warning-foreground' : 'text-muted-foreground',
              )}
              title={
                counts
                  ? value < 1
                    ? 'Counts as half a present day in every percentage'
                    : 'Counts as a full present day'
                  : 'Absent and leave give no attendance'
              }
            >
              {valueLabel(counts ? value : 0)}
              {counts && value < 1 ? ' · half day' : ''}
            </span>
          );
        },
      },
      {
        accessorKey: 'description',
        header: 'When to use it',
        meta: 'When to use it',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.description ?? '—'}</span>
        ),
      },
      {
        id: 'state',
        header: 'In the register',
        meta: 'In the register',
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant={row.original.is_active ? 'default' : 'outline'}>
            {row.original.is_active ? 'Offered' : 'Archived'}
          </Badge>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <BuiltIn audience={audience} />

      <RecordManager
        records={types}
        columns={columns}
        fields={fields}
        schema={schema}
        toDefaults={(record) => ({
          name: record?.name ?? '',
          code: record?.code ?? '',
          counts_as: (record?.counts_as ?? 'present') as StudentStatusTypeInput['counts_as'],
          // A stored 0 is an absent or leave status, where the field is not
          // read; the select still needs one of its own two answers.
          attendance_value: (Number(record?.attendance_value) === 0.5
            ? '0.5'
            : '1') as StudentStatusTypeInput['attendance_value'],
          description: record?.description ?? '',
        })}
        onCreate={actions.create}
        onUpdate={(id, values) => actions.update({ ...values, id })}
        onArchive={(id) => actions.archive({ id })}
        onRestore={(id) => actions.restore({ id })}
        isArchived={(record) => !record.is_active}
        describeRecord={(record) => `“${record.name}”`}
        labels={{
          singular: 'status',
          plural: 'statuses',
          emptyTitle: 'No statuses of your own yet',
          emptyDescription:
            audience === 'student'
              ? 'Add the ones your school marks — On Duty (OD), Half Day (HD) at 50%, Medical (MD)… Each appears in the register beside Present, Absent, Late and Leave.'
              : 'Add the ones your staffroom marks — On Duty (OD), Half Day (HD) at 50%, Permission (PR)… Each appears in the register beside Present, Absent and Leave.',
          dialogDescription:
            'It appears in the register beside the built-in statuses. In reports it counts as the status you choose, worth the share of a day you set. Both are fixed once the status has been used.',
        }}
        canEdit={canEdit}
      />
    </div>
  );
}
