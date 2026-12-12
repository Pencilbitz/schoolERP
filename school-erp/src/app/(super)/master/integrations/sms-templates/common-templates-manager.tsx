'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  ALERT_MODULE_LABELS,
  alertModules,
} from '@/features/communication/alert-catalogue';
import { countDltBlanks } from '@/features/communication/blanks';
import {
  COMMUNICATION_AUDIENCES,
  COMMUNICATION_AUDIENCE_LABELS,
} from '@/features/communication/schema';
import {
  createPlatformSmsTemplate,
  deletePlatformSmsTemplate,
  updatePlatformSmsTemplate,
} from '@/features/platform/sms-templates/actions';
import {
  platformSmsTemplateSchema,
  type PlatformSmsTemplateInput,
} from '@/features/platform/sms-templates/schema';
import type { PlatformSmsTemplateRow } from '@/types/database';

const AUDIENCE_OPTIONS = COMMUNICATION_AUDIENCES.map((value) => ({
  value,
  label: COMMUNICATION_AUDIENCE_LABELS[value],
}));

/** The same modules a school files its own templates under. */
const CATEGORY_OPTIONS = [
  { value: 'general', label: 'General notice' },
  ...alertModules().map((module) => ({
    value: module,
    label: ALERT_MODULE_LABELS[module].label,
  })),
];

function fields(header: string | null): ManagedField<PlatformSmsTemplateInput>[] {
  return [
    {
      name: 'name',
      label: 'Template name',
      placeholder: 'Holiday notice',
      required: true,
      wide: false,
      description: 'What schools see in the list when they write a message.',
    },
    {
      name: 'title',
      label: 'Subject',
      placeholder: 'School holiday',
      required: true,
      wide: false,
      description: 'An SMS has no subject. This is the title the message is saved under.',
    },
    {
      name: 'body',
      label: 'Approved wording',
      type: 'textarea',
      wide: true,
      required: true,
      description:
        'Paste the wording exactly as it was approved, with each {#var#} left in. Schools fill in the {#var#} parts before sending. If any other word is different, the SMS is refused.',
    },
    {
      name: 'dlt_template_id',
      label: 'DLT template ID',
      required: true,
      wide: false,
      description: header
        ? `The ID this wording was approved under on the ${header} sender.`
        : 'The ID this wording was approved under on the company sender.',
    },
    {
      name: 'category',
      label: 'Module',
      type: 'select',
      options: CATEGORY_OPTIONS,
      wide: false,
    },
    { name: 'audience', label: 'Audience', type: 'select', options: AUDIENCE_OPTIONS, wide: false },
    { name: 'sort_order', label: 'Order', type: 'number', min: 0, wide: false },
    {
      name: 'note',
      label: 'Note',
      type: 'textarea',
      wide: true,
      description: 'For the team only. For example, when it was approved.',
    },
    {
      name: 'is_active',
      label: 'Offered to schools',
      type: 'switch',
      wide: false,
      description: 'Turn off to hide it from every school without deleting it.',
    },
  ];
}

export function CommonTemplatesManager({
  templates,
  header,
  canEdit,
  canDelete,
}: {
  templates: PlatformSmsTemplateRow[];
  header: string | null;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const columns = useMemo<ColumnDef<PlatformSmsTemplateRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Template',
        meta: 'Template',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {CATEGORY_OPTIONS.find((option) => option.value === row.original.category)?.label ??
                row.original.category}
              {' · '}
              {COMMUNICATION_AUDIENCE_LABELS[row.original.audience]}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'body',
        header: 'Wording',
        meta: 'Wording',
        cell: ({ row }) => {
          const blanks = countDltBlanks(row.original.body);
          return (
            <div className="min-w-0 max-w-[28rem]">
              <p className="line-clamp-2 text-xs">{row.original.body}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {blanks === 0
                  ? 'Nothing to fill in'
                  : blanks === 1
                    ? '1 part to fill in'
                    : `${blanks} parts to fill in`}
              </p>
            </div>
          );
        },
      },
      {
        accessorKey: 'dlt_template_id',
        header: 'DLT ID',
        meta: 'DLT ID',
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.dlt_template_id}</span>,
      },
      {
        accessorKey: 'is_active',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) =>
          row.original.is_active ? (
            <Badge variant="secondary">Offered</Badge>
          ) : (
            <Badge variant="outline">Hidden</Badge>
          ),
      },
    ],
    [],
  );

  return (
    <RecordManager
      records={templates}
      columns={columns}
      fields={fields(header)}
      schema={platformSmsTemplateSchema}
      dialogClassName="sm:max-w-2xl"
      toDefaults={(record) => ({
        name: record?.name ?? '',
        title: record?.title ?? '',
        body: record?.body ?? '',
        dlt_template_id: record?.dlt_template_id ?? '',
        category: record?.category ?? 'general',
        audience: record?.audience ?? 'all',
        note: record?.note ?? '',
        is_active: record?.is_active ?? true,
        sort_order: record?.sort_order ?? 0,
      })}
      onCreate={createPlatformSmsTemplate}
      onUpdate={updatePlatformSmsTemplate}
      onDelete={canDelete ? deletePlatformSmsTemplate : undefined}
      describeRecord={(record) => `“${record.name}”`}
      labels={{
        singular: 'common template',
        plural: 'common templates',
        emptyTitle: 'No common templates yet',
        emptyDescription: header
          ? `Add the SMS wording approved on ${header}. Every school that sends on ${header} can then use it.`
          : 'Set the company sender first, then add the wording approved on it.',
        dialogDescription:
          'Schools on the company sender pick this when they write a message. They can only change the {#var#} parts.',
      }}
      canEdit={canEdit}
    />
  );
}
