'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ColumnDef } from '@tanstack/react-table';
import {
  CircleCheck,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
  Variable,
  type AppIcon,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataTable } from '@/components/shared/data-table';
import { SelectField, TextField } from '@/components/shared/form-fields';
import {
  createMergeField,
  deleteMergeField,
  updateMergeField,
  type MergeFieldInput,
} from '@/features/templates/actions';
import { CopyToken } from '@/features/templates/copy-token';
import { mergeFieldSchema } from '@/features/templates/schema';
import { compactSpelling, erpSpelling } from '@/features/templates/variable-aliases';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { TemplateMergeFieldRow } from '@/types/database';

/**
 * The sources offered in the picker.
 *
 * ── Why this list is NOT a resolvability check ─────────────────────────────
 * It reads like one and it must not be used as one. Each KIND of document
 * assembles its own token map — `merge.ts` for students, staff, enquiries and
 * fee receipts, `exams/report-card-print.ts` for a report card,
 * `fees/wallet-receipt-print.ts` and `fees/reversal-print.ts` for the money
 * papers — and this list is only the first of them. Judging a variable against
 * it marks `{{exam_name}}` and `{{wallet_balance}}` as broken when they print
 * perfectly, which `templates/sample.ts` already records the cost of: warning
 * about tokens that resolve fine is how a school learns to ignore the warning
 * that matters.
 *
 * The one thing this screen does say about a source is the case it can check
 * without guessing — see `isCustomFieldSource` below.
 */
const BUILT_IN_SOURCES = [
  'student_name', 'first_name', 'middle_name', 'last_name', 'dob', 'age_as_on', 'gender',
  'birth_place', 'nationality', 'religion', 'caste', 'category', 'blood_group',
  'identification_marks', 'mother_tongue', 'class', 'section', 'admission_no', 'admission_date',
  'enquiry_no', 'application_no', 'academic_year', 'letter_no', 'parent_name', 'father_name',
  'mother_name', 'phone', 'email', 'address', 'occupation', 'annual_income', 'previous_school',
  'passout_class', 'board', 'percentage', 'passout_year', 'receipt_no', 'fee_amount',
  'amount_words', 'payment_mode', 'payment_modes', 'payment_summary', 'payment_date', 'fee_for',
  'school_name', 'school_address',
  'school_phone', 'school_email', 'school_board', 'date',
  // The numbers the document itself carries, as opposed to the ones its subject
  // carries. Each is filled by a series on Settings → Document numbering, taken
  // as the document is issued; see the catalogue in features/numbering, which is
  // the list this half of the palette must agree with.
  'tc_no', 'challan_no', 'certificate_no', 'employee_no',
] as const;

const BUILT_IN_SET: ReadonlySet<string> = new Set(BUILT_IN_SOURCES);

/**
 * Whether this variable points at a field the school invented.
 *
 * The one claim this screen can make without guessing which document a
 * variable will be printed on. A custom field lives in the record's
 * `custom_fields` bag, and NO print path reads that bag — every one of them
 * builds its values from fixed record columns and the `details` bag. So a
 * variable sourced from a custom field is inserted happily by the designer and
 * comes out as a gap on the page, on every document, always.
 *
 * Checked against the school's own active definitions rather than a hardcoded
 * list, so it stays true as fields are added and retired.
 */
function isCustomFieldSource(sourceKey: string, customKeys: ReadonlySet<string>): boolean {
  return !BUILT_IN_SET.has(sourceKey) && customKeys.has(sourceKey);
}

/* -------------------------------------------------------------------------- */
/* The summary strip                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Four figures, above a table of sixty rows.
 *
 * Not `StatCard`: these are counts of a list already on screen, not the
 * headline figures of a dashboard, and a row of 90px tiles over a data table
 * pushes the table itself below the fold. Compact, one line each, and the one
 * that matters — how many variables print nothing — is the only one that ever
 * changes colour.
 */
function Figure({
  icon: Icon,
  label,
  value,
  tone = 'neutral',
}: {
  icon: AppIcon;
  label: string;
  value: number | string;
  tone?: 'neutral' | 'good' | 'warn' | 'bad';
}) {
  const TONES = {
    neutral: 'bg-muted text-muted-foreground',
    good: 'bg-success-subtle text-success-strong',
    warn: 'bg-warning-subtle text-warning-strong',
    bad: 'bg-destructive-subtle text-destructive',
  } as const;

  return (
    <div className="flex items-center gap-3 rounded-none border border-border/80 bg-card px-3.5 py-3 shadow-xs">
      <span
        className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg', TONES[tone])}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="text-lg leading-none font-semibold tabular-nums tracking-tight">{value}</p>
        <p className="mt-1 truncate text-[11px] text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The screen                                                                 */
/* -------------------------------------------------------------------------- */

export function MergeFieldsManager({
  mergeFields,
  customFields,
  canEdit,
}: {
  mergeFields: TemplateMergeFieldRow[];
  customFields: { field_key: string; label: string; stakeholders: string[] }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ open: boolean; record: TemplateMergeFieldRow | null }>({
    open: false,
    record: null,
  });
  /** `null` is "every category". Filtered here rather than through the table's
      own filter state so the chip counts and the rows can never disagree. */
  const [category, setCategory] = useState<string | null>(null);

  const customKeys = useMemo(
    () => new Set(customFields.map((field) => field.field_key)),
    [customFields],
  );

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const field of mergeFields) {
      counts.set(field.category, (counts.get(field.category) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [mergeFields]);

  const fromCustomField = useMemo(
    () => mergeFields.filter((field) => isCustomFieldSource(field.source_key, customKeys)).length,
    [mergeFields, customKeys],
  );

  const rows = useMemo(
    () => (category ? mergeFields.filter((field) => field.category === category) : mergeFields),
    [mergeFields, category],
  );

  const columns = useMemo<ColumnDef<TemplateMergeFieldRow, unknown>[]>(
    () => [
      {
        accessorKey: 'label',
        header: 'Label',
        meta: 'Label',
        cell: ({ row }) => <span className="font-medium">{row.original.label}</span>,
      },
      {
        accessorKey: 'token',
        header: 'Token',
        meta: 'Token',
        /**
         * Both spellings, both copyable.
         *
         * The engine resolves `{{student_name}}` and `$!studentname` from the
         * same value — one field, written two ways — and until this column said
         * so, the second was undiscoverable. A school migrating designs in from
         * an ERP that spells them compactly had no way to learn that its
         * `$!fathername` would work here, or what this product calls the field
         * it could not get to print.
         */
        cell: ({ row }) => {
          const alias = compactSpelling(row.original.token);
          /* The ERP's own WORD, where it differs — `branchname` for the school's
             name. A school migrating a card searches for the word it already
             writes, and this column is the only place that can answer. */
          const erp = erpSpelling(row.original.token);
          return (
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <CopyToken text={`$!${row.original.token}`} />
              {alias && <CopyToken text={`$!${alias}`} muted />}
              {erp && <CopyToken text={`$!${erp}`} muted />}
            </div>
          );
        },
      },
      {
        accessorKey: 'source_key',
        header: 'Resolves from',
        meta: 'Resolves from',
        /**
         * The key itself, plus the one warning this screen can stand behind:
         * a source that is a school custom field has nothing behind it on any
         * document, and looks identical to one that works until the page comes
         * out of the printer.
         */
        cell: ({ row }) => (
          <div className="min-w-0">
            <span className="block truncate font-mono text-xs">{row.original.source_key}</span>
            {/* Said only where it is true. A second line under every row would
                be forty repetitions of "fine" to make one row stand out. */}
            {isCustomFieldSource(row.original.source_key, customKeys) && (
              <span className="block truncate text-[11px] text-warning-strong">
                Custom field — prints blank
              </span>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'category',
        header: 'Category',
        meta: 'Category',
        cell: ({ row }) => (
          <Badge variant="outline">{row.original.category.replace(/-/g, ' ')}</Badge>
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
                    description={`Templates still using $!${row.original.token} will print a blank instead of a value.`}
                    confirmLabel="Delete"
                    destructive
                    onConfirm={async () => {
                      toastResult(await deleteMergeField(row.original.id), 'Merge field deleted.');
                      router.refresh();
                    }}
                  />
                </div>
              ),
            } satisfies ColumnDef<TemplateMergeFieldRow, unknown>,
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, customKeys],
  );

  const addButton = (
    <Button size="sm" onClick={() => setDialog({ open: true, record: null })}>
      <Plus className="size-4" aria-hidden />
      Add variable
    </Button>
  );

  return (
    <div className="space-y-4">
      {/* ── What this palette amounts to ─────────────────────────────────── */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Figure icon={Variable} label="Placeholders available" value={mergeFields.length} />
        <Figure icon={CircleCheck} label="Groups in the palette" value={categories.length} tone="good" />
        <Figure
          icon={TriangleAlert}
          label="Sourced from a custom field"
          value={fromCustomField}
          tone={fromCustomField > 0 ? 'warn' : 'neutral'}
        />
      </div>

      {fromCustomField > 0 && (
        <p className="rounded-xl border border-warning/40 bg-warning-subtle px-3.5 py-2.5 text-[11.5px] leading-relaxed text-warning-foreground">
          <span className="font-semibold">
            {fromCustomField === 1
              ? 'One variable is sourced from a custom field.'
              : `${fromCustomField} variables are sourced from custom fields.`}
          </span>{' '}
          A custom field lives in the record’s own bag, and the print paths build their values from
          fixed record columns instead — so these tokens are inserted happily by the designer and
          come out as a gap on the page. Marked on the rows below.
        </p>
      )}

      {/* ── Category chips ───────────────────────────────────────────────
          Plain buttons rather than a Select: the whole point is seeing how the
          palette is divided up, and a closed dropdown shows one category at a
          time. */}
      {categories.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setCategory(null)}
            aria-pressed={category === null}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
              category === null
                ? 'border-primary/45 bg-primary/10 text-primary-strong'
                : 'border-border bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground',
            )}
          >
            All
            <span className="tabular-nums opacity-60">{mergeFields.length}</span>
          </button>
          {categories.map(([name, count]) => (
            <button
              key={name}
              type="button"
              onClick={() => setCategory(name === category ? null : name)}
              aria-pressed={name === category}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                name === category
                  ? 'border-primary/45 bg-primary/10 text-primary-strong'
                  : 'border-border bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground',
              )}
            >
              {name.replace(/-/g, ' ')}
              <span className="tabular-nums opacity-60">{count}</span>
            </button>
          ))}
        </div>
      )}

      <DataTable
        columns={columns}
        data={rows}
        searchPlaceholder="Search variables…"
        emptyTitle={category ? `Nothing in ${category.replace(/-/g, ' ')}` : 'No merge fields'}
        emptyDescription={
          category
            ? 'This category has no variables. Clear the filter to see the rest.'
            : 'A default set is created with every school. Add your own for custom fields.'
        }
        emptyAction={canEdit && !category ? addButton : undefined}
        toolbar={canEdit ? () => addButton : undefined}
        getRowId={(row) => row.id}
        pageSize={50}
      />

      <MergeFieldDialog
        open={dialog.open}
        record={dialog.record}
        customFields={customFields}
        customKeys={customKeys}
        categories={[...new Set(mergeFields.map((f) => f.category))]}
        onClose={() => setDialog({ open: false, record: null })}
      />
    </div>
  );
}

function MergeFieldDialog({
  open,
  record,
  customFields,
  customKeys,
  categories,
  onClose,
}: {
  open: boolean;
  record: TemplateMergeFieldRow | null;
  customFields: { field_key: string; label: string; stakeholders: string[] }[];
  customKeys: ReadonlySet<string>;
  categories: string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<MergeFieldInput>({
    resolver: zodResolver(mergeFieldSchema),
    values: {
      category: record?.category ?? 'Custom',
      label: record?.label ?? '',
      token: record?.token ?? '',
      source_key: record?.source_key ?? '',
      sort_order: record?.sort_order ?? 0,
    },
  });

  /**
   * The record's own values first, then the school's custom fields.
   *
   * The custom fields are still offered — a school that stores a bus route
   * against the student can reasonably want a token for it, and one day the
   * print paths will read that bag. Until they do, the option says what will
   * actually happen rather than pretending, and choosing one raises the notice
   * below.
   */
  const sourceOptions = [
    ...BUILT_IN_SOURCES.map((key) => ({ label: key, value: key })),
    ...customFields.map((field) => ({
      label: `${field.label} — custom field (prints blank)`,
      value: field.field_key,
    })),
  ];

  const categoryOptions = [
    ...new Set([
      ...categories,
      'Admission-Student-Details',
      'Parent-Contact-Details',
      'Previous-School-Details',
      'School-Details',
      'Fee-Receipt-Details',
      'Custom',
    ]),
  ].map((value) => ({ label: value.replace(/-/g, ' '), value }));

  // `useWatch` rather than `form.watch`, which hands back a function the React
  // Compiler refuses to memoize — it skips the whole component when it sees one.
  const chosen = useWatch({ control: form.control, name: 'source_key' });
  const chosenIsCustom = Boolean(chosen) && isCustomFieldSource(chosen, customKeys);

  function onSubmit(values: MergeFieldInput) {
    startTransition(async () => {
      const result = record
        ? await updateMergeField(record.id, values)
        : await createMergeField(values);
      if (handleActionResult(form, result, { successMessage: 'Merge field saved.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{record ? 'Edit variable' : 'Add merge variable'}</DialogTitle>
          <DialogDescription>
            The token is what a designer inserts, and the source is the value it becomes.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField
              control={form.control}
              name="label"
              label="Label"
              placeholder="Bus route"
              required
              description="Shown on the button in the Labels panel."
            />
            <TextField
              control={form.control}
              name="token"
              label="Token"
              placeholder="bus_route"
              required
              description="Inserted as {{bus_route}}."
            />
            <SelectField
              control={form.control}
              name="source_key"
              label="Resolves from"
              options={sourceOptions}
              required
            />

            {/* Said at the moment of choosing, not discovered on a printed
                certificate. */}
            {chosenIsCustom && (
              <p className="rounded-xl border border-warning/40 bg-warning-subtle px-3 py-2 text-[11px] leading-relaxed text-warning-foreground">
                This source is a custom field. No print path reads the custom-field bag — they build
                their values from fixed record columns — so this token will be inserted by the
                designer and print blank on every document.
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                control={form.control}
                name="category"
                label="Category"
                options={categoryOptions}
              />
              <TextField
                control={form.control}
                name="sort_order"
                label="Display order"
                type="number"
                min={0}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save variable
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
