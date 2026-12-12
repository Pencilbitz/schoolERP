'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Pencil, Plus, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataTable } from '@/components/shared/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { deleteCustomField } from '@/features/custom-fields/actions';
import {
  FIELD_TYPE_LABELS,
  FORM_LABELS,
  FORMS,
  STAKEHOLDER_LABELS,
  STAKEHOLDERS,
} from '@/features/custom-fields/constants';
import { FieldDialog } from '@/features/custom-fields/field-dialog';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { CustomFieldCatalogRow, FormKey, Stakeholder } from '@/types/database';

/**
 * One page for every custom field in the school.
 *
 * It replaced three near-identical screens — Student fields, Staff fields and
 * Admission fields — that between them made the same question look like three
 * unrelated ones. The single list is not only less to maintain: it is the only
 * place the interesting fact is visible, which is that one field can be asked on
 * several forms, of several people, and that its answer is the same answer.
 */

type StakeholderFilter = Stakeholder | 'all';
type FormFilter = FormKey | 'all';

export function CustomFieldsWorkbench({
  catalog,
  canEdit,
  initialStakeholder,
  initialForm,
}: {
  catalog: CustomFieldCatalogRow[];
  canEdit: boolean;
  initialStakeholder?: string;
  initialForm?: string;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ open: boolean; record: CustomFieldCatalogRow | null }>({
    open: false,
    record: null,
  });
  const [stakeholder, setStakeholder] = useState<StakeholderFilter>(
    STAKEHOLDERS.some((s) => s.value === initialStakeholder)
      ? (initialStakeholder as Stakeholder)
      : 'all',
  );
  const [form, setForm] = useState<FormFilter>(
    FORMS.some((f) => f.value === initialForm) ? (initialForm as FormKey) : 'all',
  );

  const rows = useMemo(
    () =>
      catalog.filter(
        (row) =>
          (stakeholder === 'all' || row.stakeholders.includes(stakeholder)) &&
          (form === 'all' || row.placements.some((p) => p.form_key === form)),
      ),
    [catalog, stakeholder, form],
  );

  const columns = useMemo<ColumnDef<CustomFieldCatalogRow, unknown>[]>(
    () => [
      {
        accessorKey: 'label',
        header: 'Question',
        meta: 'Question',
        cell: ({ row }) => (
          <div className="min-w-0 space-y-1">
            <p className="truncate font-medium">{row.original.label}</p>
            <p className="truncate font-mono text-xs text-muted-foreground">
              {row.original.field_key}
            </p>
          </div>
        ),
      },
      {
        id: 'stakeholders',
        header: 'About',
        meta: 'About',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.stakeholders.map((who) => (
              <Badge key={who} variant="info" className="font-normal">
                {STAKEHOLDER_LABELS[who]}
              </Badge>
            ))}
          </div>
        ),
      },
      {
        accessorKey: 'field_type',
        header: 'Answer type',
        meta: 'Answer type',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {FIELD_TYPE_LABELS[row.original.field_type]}
          </span>
        ),
      },
      {
        id: 'placements',
        header: 'Asked on',
        meta: 'Asked on',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.placements.length === 0 ? (
            // The save RPC refuses this, so it can only come from a direct
            // database edit — but silence would read as "no forms configured
            // yet" rather than as a field nobody will ever be shown.
            <Badge variant="destructive">On no form</Badge>
          ) : (
            <div className="flex flex-wrap gap-1">
              {row.original.placements.map((placement) => (
                <Badge
                  key={placement.form_key}
                  variant={placement.is_required ? 'warning' : 'secondary'}
                  className="font-normal"
                >
                  {FORM_LABELS[placement.form_key]}
                  {placement.is_required && <span className="ml-1 font-medium">must answer</span>}
                </Badge>
              ))}
            </div>
          ),
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <span
              className={cn(
                'size-1.5 rounded-full',
                row.original.is_active ? 'bg-success' : 'bg-muted-foreground/50',
              )}
              aria-hidden
            />
            {row.original.is_active ? 'In use' : 'Switched off'}
          </span>
        ),
      },
      ...(canEdit
        ? [
            {
              id: 'actions',
              header: '',
              enableSorting: false,
              enableHiding: false,
              cell: ({ row }) => (
                <div className="flex justify-end gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    onClick={() => setDialog({ open: true, record: row.original })}
                    aria-label={`Edit ${row.original.label}`}
                  >
                    <Pencil className="size-3.5" aria-hidden />
                  </Button>
                  <ConfirmDialog
                    trigger={
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8 text-destructive"
                        aria-label={`Delete ${row.original.label}`}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    }
                    title={`Delete “${row.original.label}”?`}
                    description="Answers already saved stay in each record but are no longer shown anywhere. If you want to stop asking the question but still keep past answers visible, remove the question from the form instead of switching the field off."
                    confirmLabel="Delete field"
                    destructive
                    onConfirm={async () => {
                      toastResult(await deleteCustomField(row.original.id), 'Field deleted.');
                      router.refresh();
                    }}
                  />
                </div>
              ),
            } satisfies ColumnDef<CustomFieldCatalogRow, unknown>,
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit],
  );

  return (
    <>
      <DataTable
        columns={columns}
        data={rows}
        searchPlaceholder="Search questions…"
        emptyTitle={catalog.length === 0 ? 'No custom fields yet' : 'Nothing matches these filters'}
        emptyDescription={
          catalog.length === 0
            ? 'Add a question the built-in forms do not ask, then pick the forms that should ask it.'
            : 'Clear the “About” or “Asked on” filter to see the rest.'
        }
        emptyAction={
          canEdit && catalog.length === 0 ? (
            <Button onClick={() => setDialog({ open: true, record: null })}>
              <Plus className="size-4" aria-hidden />
              Add field
            </Button>
          ) : undefined
        }
        toolbar={() => (
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect
              label="About"
              value={stakeholder}
              onChange={(value) => setStakeholder(value as StakeholderFilter)}
              options={[
                { value: 'all', label: 'Anyone' },
                ...STAKEHOLDERS.map((s) => ({ value: s.value, label: s.label })),
              ]}
            />
            <FilterSelect
              label="Asked on"
              value={form}
              onChange={(value) => setForm(value as FormFilter)}
              options={[
                { value: 'all', label: 'Any form' },
                ...FORMS.map((f) => ({ value: f.value, label: f.label })),
              ]}
            />
            {canEdit && (
              <Button size="sm" onClick={() => setDialog({ open: true, record: null })}>
                <Plus className="size-4" aria-hidden />
                Add field
              </Button>
            )}
          </div>
        )}
        getRowId={(row) => row.id}
      />

      <FieldDialog
        key={dialog.record?.id ?? 'new'}
        open={dialog.open}
        record={dialog.record}
        onClose={() => setDialog({ open: false, record: null })}
      />
    </>
  );
}

/** The two list filters, in the same select the rest of the table uses. */
function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label={label} className="w-[11rem]">
        <span className="text-muted-foreground">{label}:</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
