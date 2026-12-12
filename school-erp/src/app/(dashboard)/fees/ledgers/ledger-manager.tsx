'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  archiveFeeLedger,
  createFeeLedger,
  restoreFeeLedger,
  updateFeeLedger,
} from '@/features/fees/actions';
import { LEDGER_GROUPS, LEDGER_GROUP_LABELS, feeLedgerSchema } from '@/features/fees/schema';
import type { FeeLedgerInput } from '@/features/fees/schema';
import type { FeeLedgerRow } from '@/types/database';

const FIELDS: ManagedField<FeeLedgerInput>[] = [
  { name: 'name', label: 'Ledger name', placeholder: 'Tuition Income', required: true },
  {
    name: 'code',
    label: 'Code',
    placeholder: '4001',
    description: 'The code in your own books, if you use one. Left blank is fine.',
  },
  {
    name: 'ledger_group',
    label: 'Group',
    type: 'select',
    required: true,
    options: LEDGER_GROUPS.map((value) => ({ value, label: LEDGER_GROUP_LABELS[value] })),
    description:
      'Income is money the school has earned. Held money is money the school will return. For example, a caution deposit refunded when a student leaves was never income. The reports show the two separately, so a year with many deposits does not look like a profitable year. A fee head marked as a refundable deposit cannot have an income ledger.',
    wide: true,
  },
  { name: 'description', label: 'Description', type: 'textarea', wide: true },
  { name: 'sort_order', label: 'Order', type: 'number', min: 0 },
  { name: 'is_active', label: 'Active', type: 'switch' },
];

/**
 * The chart of accounts a school's fee collection is reported under.
 *
 * A `RecordManager` rather than a full-page editor, unlike the fee head: a
 * ledger is a name, a code and which of two groups it belongs to. There is
 * nothing here to scroll past, and a dialog keeps the list — which is what the
 * accountant is actually reading — on screen while one row is edited.
 */
export function LedgerManager({
  ledgers,
  headsByLedger,
  canEdit,
}: {
  ledgers: FeeLedgerRow[];
  /**
   * The live fee heads pointed at each ledger, by name.
   *
   * Names rather than a count, because the count answered only "is anything
   * mapped here" while the question in front of a chart of accounts is whether
   * the RIGHT things are mapped here. A transport head sitting in Tuition
   * Income is invisible to a number and obvious to a list.
   */
  headsByLedger: Record<string, string[]>;
  canEdit: boolean;
}) {
  const columns = useMemo<ColumnDef<FeeLedgerRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Ledger',
        meta: 'Ledger',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.description ?? 'No description'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => (
          <span className="font-mono text-sm text-muted-foreground">
            {row.original.code ?? '—'}
          </span>
        ),
      },
      {
        accessorKey: 'ledger_group',
        header: 'Group',
        meta: 'Group',
        // "Held" rather than "Liability" on the row itself. The accounting word
        // is correct and is what the editor teaches; the reader scanning eight
        // rows wants the distinction, not the term, and "held" is the half of
        // it that cannot be misread.
        cell: ({ row }) => (
          <Badge variant={row.original.ledger_group === 'liability' ? 'outline' : 'secondary'}>
            {row.original.ledger_group === 'liability' ? 'Held' : 'Income'}
          </Badge>
        ),
      },
      {
        id: 'heads',
        header: 'Heads reported here',
        meta: 'Heads reported here',
        enableSorting: false,
        /**
         * What is actually pointed at this ledger.
         *
         * A ledger nothing points at is either new or a mistake, and only the
         * person reading it knows which — so an empty one says so plainly
         * rather than showing a bare zero. Three names then a remainder: enough
         * to catch a head filed in the wrong account, short enough that eight
         * rows still read as a table.
         */
        cell: ({ row }) => {
          const names = headsByLedger[row.original.id] ?? [];
          if (names.length === 0) {
            return <span className="text-sm text-muted-foreground">None mapped</span>;
          }

          const shown = names.slice(0, 3);
          const rest = names.length - shown.length;

          return (
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              {shown.map((name) => (
                <span
                  key={name}
                  className="max-w-[10rem] truncate rounded-full border border-border px-2 py-0.5 text-[11px] leading-tight text-muted-foreground"
                  title={name}
                >
                  {name}
                </span>
              ))}
              {rest > 0 && (
                <span className="text-[11px] text-muted-foreground" title={names.join(', ')}>
                  +{rest} more
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: 'flags',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.archived_at && <Badge variant="outline">Retired</Badge>}
            {!row.original.archived_at && !row.original.is_active && (
              <Badge variant="outline">Inactive</Badge>
            )}
          </div>
        ),
      },
    ],
    [headsByLedger],
  );

  return (
    <RecordManager
      records={ledgers}
      columns={columns}
      fields={FIELDS}
      schema={feeLedgerSchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        code: record?.code ?? '',
        ledger_group: record?.ledger_group ?? 'income',
        description: record?.description ?? '',
        sort_order: record?.sort_order ?? 0,
        is_active: record?.is_active ?? true,
      })}
      onCreate={createFeeLedger}
      onUpdate={updateFeeLedger}
      onArchive={archiveFeeLedger}
      onRestore={restoreFeeLedger}
      isArchived={(row) => row.archived_at !== null}
      describeRecord={(record) => `“${record.name}”`}
      labels={{
        singular: 'ledger',
        plural: 'ledgers',
        emptyDescription:
          'Add the accounts your books already use — Tuition Income, Transport Income, Caution Money. Each fee head then points at one, from the head’s own editor.',
      }}
      canEdit={canEdit}
    />
  );
}
