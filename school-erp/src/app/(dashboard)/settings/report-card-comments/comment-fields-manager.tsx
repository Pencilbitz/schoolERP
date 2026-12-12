'use client';

import { z } from 'zod';

import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import { CopyToken } from '@/features/templates/copy-token';
import {
  createCommentField,
  retireCommentField,
  updateCommentField,
} from '@/features/exams/comment-field-actions';
import type { ReportCardCommentFieldRow } from '@/types/database';

/**
 * Mirrors `commentFieldSchema` on the server, minus the parts a form cannot
 * express. The server is still the authority — this is what lets the dialog
 * mark the offending box instead of the save coming back with a sentence.
 */
const formSchema = z.object({
  field_key: z
    .string()
    .trim()
    .min(1, 'A key is required')
    .max(60)
    .regex(
      /^[a-z][a-z0-9_]*$/,
      'Lower-case letters, digits and underscores only, starting with a letter',
    ),
  label: z.string().trim().min(1, 'A label is required').max(80),
  field_type: z.enum(['text', 'multiline', 'number', 'image']),
  sort_order: z.coerce.number<number>().int().min(0).max(999),
  is_active: z.boolean(),
});

type FormValues = z.input<typeof formSchema>;

const TYPE_LABELS: Record<ReportCardCommentFieldRow['field_type'], string> = {
  text: 'One line',
  multiline: 'A paragraph',
  number: 'A number',
  image: 'A picture',
};

const FIELDS: ManagedField<FormValues>[] = [
  {
    name: 'label',
    label: 'What the teacher is asked',
    required: true,
    wide: true,
    placeholder: 'Things I like',
    description: 'Printed above the box on Exams → Remarks, and usually on the card too.',
  },
  {
    name: 'field_key',
    label: 'Key',
    required: true,
    placeholder: 'thingsilike',
    description: 'The card prints this as $!cs_<key>. It cannot be changed afterwards.',
  },
  {
    name: 'field_type',
    label: 'Kind of answer',
    type: 'select',
    options: [
      { value: 'text', label: 'One line' },
      { value: 'multiline', label: 'A paragraph' },
      { value: 'number', label: 'A number' },
      { value: 'image', label: 'A picture' },
    ],
  },
  { name: 'sort_order', label: 'Order', type: 'number', min: 0 },
  { name: 'is_active', label: 'Asked this year', type: 'switch' },
];

export function CommentFieldsManager({
  fields,
  canEdit,
}: {
  fields: ReportCardCommentFieldRow[];
  canEdit: boolean;
}) {
  return (
    <RecordManager<ReportCardCommentFieldRow, FormValues>
      records={fields}
      canEdit={canEdit}
      schema={formSchema}
      fields={FIELDS}
      columns={[
        {
          accessorKey: 'label',
          header: 'Asked',
          meta: 'Asked',
          cell: ({ row }) => <span className="font-medium">{row.original.label}</span>,
        },
        {
          accessorKey: 'field_key',
          header: 'On the card',
          meta: 'On the card',
          /* The token, click to copy — the only thing a designer needs from
             this screen, and retyping `$!cs_myfavouritecolours` by eye is how
             a card ends up with one silently missing letter. */
          cell: ({ row }) => <CopyToken text={`$!cs_${row.original.field_key}`} />,
        },
        {
          accessorKey: 'field_type',
          header: 'Answer',
          meta: 'Answer',
          cell: ({ row }) => (
            <span className="text-muted-foreground">{TYPE_LABELS[row.original.field_type]}</span>
          ),
        },
      ]}
      toDefaults={(record) => ({
        field_key: record?.field_key ?? '',
        label: record?.label ?? '',
        field_type: record?.field_type ?? 'text',
        sort_order: record?.sort_order ?? 0,
        is_active: record?.is_active ?? true,
      })}
      onCreate={(values) => createCommentField(values)}
      /* The key is dropped on the way out. It is the token AND the column every
         sentence is stored under, so renaming it would orphan the remarks and
         break the design at once — and say nothing, because the card would
         simply print blank. */
      onUpdate={(id, values) => updateCommentField(id, { ...values, field_key: undefined })}
      /* Retire, never delete: see the migration's note on why there is no
         foreign key onto this table. */
      onArchive={retireCommentField}
      isArchived={(record) => !record.is_active}
      labels={{
        singular: 'commentary field',
        plural: 'commentary fields',
        emptyTitle: 'No commentary asked for yet',
        emptyDescription:
          'A holistic card is mostly these — “Things I like”, “My favourite colours”. Add one and it appears on Exams → Remarks for every teacher to fill in.',
        searchPlaceholder: 'Search commentary…',
      }}
      describeRecord={(record) => record.label}
    />
  );
}
