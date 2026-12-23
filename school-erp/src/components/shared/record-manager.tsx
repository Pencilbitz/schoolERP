'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ColumnDef } from '@tanstack/react-table';
import {
  Archive,
  ArchiveRestore,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Trash2,
  type AppIcon,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  useForm,
  type DefaultValues,
  type FieldValues,
  type Resolver,
} from 'react-hook-form';
import type { z } from 'zod';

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
import { ManagedFields, type ManagedField } from '@/components/shared/managed-fields';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Re-exported so the screens that already import it from here keep working —
 * the descriptors and their renderer live in `managed-fields.tsx` now, because
 * a second screen needed to render the same field list in a different frame.
 */
export type { ManagedField };

export interface RecordManagerProps<TRecord extends { id: string }, TValues extends FieldValues> {
  records: TRecord[];
  columns: ColumnDef<TRecord, unknown>[];
  fields: ManagedField<TValues>[];
  /** A schema whose INPUT is the form's value shape. */
  schema: z.ZodType<unknown, TValues>;
  /** Build form values from an existing record, or the blank defaults. */
  toDefaults: (record: TRecord | null) => DefaultValues<TValues>;
  onCreate: (values: TValues) => Promise<ActionResult<{ id: string }>>;
  onUpdate: (id: string, values: TValues) => Promise<ActionResult<null>>;
  onDelete?: (id: string) => Promise<ActionResult<null>>;
  /**
   * Retire a record instead of deleting it.
   *
   * Supplied by screens whose rows are pointed at by something permanent — the
   * whole fee module since 0126, where the database refuses a delete outright
   * because receipts reference these masters. Passing `onArchive` replaces the
   * delete control rather than adding to it: offering both would put a button
   * on the screen that can only ever produce the trigger's refusal.
   */
  onArchive?: (id: string) => Promise<ActionResult<null>>;
  /** Put a retired record back. Shown only on rows `isArchived` says are out. */
  onRestore?: (id: string) => Promise<ActionResult<null>>;
  /** Whether this row is currently retired. Required for the restore control. */
  isArchived?: (record: TRecord) => boolean;
  labels: {
    singular: string;
    plural: string;
    emptyTitle?: string;
    emptyDescription?: string;
    searchPlaceholder?: string;
    dialogDescription?: string;
  };
  /**
   * The glyph in the add/edit dialog's header tile. Omit it and the dialog
   * wears the screen's own menu icon (see `ScreenDialogIcon`); pass one only
   * where the record deserves a different mark from the page it lists on.
   */
  dialogIcon?: AppIcon;
  /** Text used in the delete confirmation, given the record. */
  describeRecord?: (record: TRecord) => string;
  /**
   * Why this particular row may not be changed, or null when it may.
   *
   * `canEdit` is the grant — "may this person change bank accounts at all" —
   * and it is answered once for the whole table. This is the other question,
   * asked per row: some records are owned elsewhere even for someone holding
   * the grant. A bank account the payment gateway settles into is the first
   * case (0310): the operator entered it at the gateway alongside the API keys,
   * so editing the copy here would only make the two disagree.
   *
   * A locked row keeps its place in the table and loses its controls, replaced
   * by a padlock carrying this sentence — rather than being hidden, which would
   * read as "somebody deleted it", or left clickable with a refusal behind it,
   * which teaches a clerk that the screen lies.
   */
  lockRecord?: (record: TRecord) => string | null;
  canEdit: boolean;
  pageSize?: number;
  /**
   * Width of the edit dialog. Defaults to the narrow one every flat master
   * list wants; a screen whose record genuinely has fifteen fields on it says
   * so rather than scrolling them past a 448px window.
   *
   * MUST carry the `sm:` prefix — `DialogContent`'s own base class is
   * `sm:max-w-lg`, and a bare `max-w-*` loses to it at every width above
   * mobile, silently.
   */
  dialogClassName?: string;
}

/**
 * A complete CRUD screen driven by a Zod schema and a field list.
 *
 * The fee module alone needs five of these; writing them by hand would be five
 * copies of the same 250 lines. Anything with a bespoke layout (classes,
 * roles, admission documents) still gets its own purpose-built screen — this is
 * for the flat master-data lists where a table plus a dialog is genuinely the
 * right shape.
 */
export function RecordManager<TRecord extends { id: string }, TValues extends FieldValues>({
  records,
  columns,
  fields,
  schema,
  toDefaults,
  onCreate,
  onUpdate,
  onDelete,
  onArchive,
  onRestore,
  isArchived,
  labels,
  dialogIcon,
  describeRecord,
  lockRecord,
  canEdit,
  pageSize = 25,
  dialogClassName = 'sm:max-w-md',
}: RecordManagerProps<TRecord, TValues>) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ open: boolean; record: TRecord | null }>({
    open: false,
    record: null,
  });
  // Bumped every time the dialog opens, and folded into RecordDialog's `key`
  // below. The dialog's `useForm` only resets when its `values` prop is
  // *judged* to have changed — two "Add" clicks in a row, or an edit closed
  // without saving followed immediately by "Add", can otherwise leave the
  // previous record's values on screen. A changing key forces React to throw
  // the old form instance away and mount a genuinely fresh one every open,
  // which is the only reset that can't be second-guessed by a diffing check.
  const [dialogSeq, setDialogSeq] = useState(0);

  const tableColumns = useMemo<ColumnDef<TRecord, unknown>[]>(() => {
    if (!canEdit) return columns;

    return [
      ...columns,
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const locked = lockRecord?.(row.original) ?? null;

          if (locked) {
            return (
              <div className="flex justify-end">
                <span
                  className="flex size-8 items-center justify-center text-muted-foreground"
                  title={locked}
                  aria-label={locked}
                  role="img"
                >
                  <Lock className="size-3.5" aria-hidden />
                </span>
              </div>
            );
          }

          return (
          <div className="flex justify-end gap-1">
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              onClick={() => {
                setDialog({ open: true, record: row.original });
                setDialogSeq((n) => n + 1);
              }}
              aria-label={`Edit ${labels.singular}`}
            >
              <Pencil className="size-3.5" aria-hidden />
            </Button>
            {onArchive && !isArchived?.(row.original) && (
              <ConfirmDialog
                trigger={
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={`Archive ${labels.singular}`}
                  >
                    <Archive className="size-3.5" aria-hidden />
                  </Button>
                }
                title={`Archive ${describeRecord?.(row.original) ?? `this ${labels.singular}`}?`}
                description={`It stops appearing on new work but is kept, because records already refer to it. You can restore it later.`}
                confirmLabel="Archive"
                onConfirm={async () => {
                  toastResult(await onArchive(row.original.id), `${labels.singular} archived.`);
                  router.refresh();
                }}
              />
            )}
            {onRestore && isArchived?.(row.original) && (
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label={`Restore ${labels.singular}`}
                onClick={async () => {
                  toastResult(await onRestore(row.original.id), `${labels.singular} restored.`);
                  router.refresh();
                }}
              >
                <ArchiveRestore className="size-3.5" aria-hidden />
              </Button>
            )}
            {onDelete && !onArchive && (
              <ConfirmDialog
                trigger={
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8 text-destructive"
                    aria-label={`Delete ${labels.singular}`}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                }
                title={`Delete ${describeRecord?.(row.original) ?? `this ${labels.singular}`}?`}
                description="This cannot be undone. Records that are still referenced elsewhere cannot be removed."
                confirmLabel="Delete"
                destructive
                onConfirm={async () => {
                  toastResult(await onDelete(row.original.id), `${labels.singular} deleted.`);
                  router.refresh();
                }}
              />
            )}
          </div>
          );
        },
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, canEdit, onDelete, onArchive, onRestore, isArchived, lockRecord, labels.singular]);

  // Sized like the table's search box it sits beside: 36px, and 44px on a
  // phone, where the Columns button below it is 44px too.
  const addButton = (
    <Button
      className="min-h-11 sm:min-h-0"
      onClick={() => {
        setDialog({ open: true, record: null });
        setDialogSeq((n) => n + 1);
      }}
    >
      <Plus className="size-4" aria-hidden />
      Add {labels.singular}
    </Button>
  );

  return (
    <>
      <DataTable
        columns={tableColumns}
        data={records}
        getRowId={(row) => row.id}
        pageSize={pageSize}
        searchPlaceholder={labels.searchPlaceholder ?? `Search ${labels.plural}…`}
        emptyTitle={labels.emptyTitle ?? `No ${labels.plural} yet`}
        emptyDescription={labels.emptyDescription}
        emptyAction={canEdit ? addButton : undefined}
        toolbar={canEdit ? () => addButton : undefined}
      />

      <RecordDialog
        key={dialogSeq}
        open={dialog.open}
        record={dialog.record}
        fields={fields}
        schema={schema}
        toDefaults={toDefaults}
        onCreate={onCreate}
        onUpdate={onUpdate}
        labels={labels}
        icon={dialogIcon}
        dialogClassName={dialogClassName}
        onClose={() => setDialog({ open: false, record: null })}
      />
    </>
  );
}

/** The add / edit dialog alone, for screens that lay records out their own way. */
export function RecordDialog<TRecord extends { id: string }, TValues extends FieldValues>({
  open,
  record,
  fields,
  schema,
  toDefaults,
  onCreate,
  onUpdate,
  labels,
  icon,
  dialogClassName,
  onClose,
}: {
  open: boolean;
  record: TRecord | null;
  fields: ManagedField<TValues>[];
  schema: z.ZodType<unknown, TValues>;
  toDefaults: (record: TRecord | null) => DefaultValues<TValues>;
  onCreate: (values: TValues) => Promise<ActionResult<{ id: string }>>;
  onUpdate: (id: string, values: TValues) => Promise<ActionResult<null>>;
  labels: RecordManagerProps<TRecord, TValues>['labels'];
  icon?: AppIcon;
  dialogClassName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // The schema's OUTPUT is intentionally unrelated to its input (defaults and
  // coercions apply on parse), so the resolver is re-typed to the form's value
  // shape here rather than widening every caller's schema.
  const form = useForm<TValues>({
    resolver: zodResolver(schema) as Resolver<TValues>,
    values: toDefaults(record) as TValues,
  });

  function onSubmit(values: TValues) {
    startTransition(async () => {
      const result = record ? await onUpdate(record.id, values) : await onCreate(values);
      if (handleActionResult(form, result, { successMessage: `${labels.singular} saved.` })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className={cn('max-h-[90dvh] overflow-y-auto', dialogClassName)}>
        <DialogHeader icon={icon}>
          <DialogTitle>
            {record ? `Edit ${labels.singular}` : `Add ${labels.singular}`}
          </DialogTitle>
          <DialogDescription>
            {labels.dialogDescription ??
              (record
                ? `Change the details of this ${labels.singular.toLowerCase()} and save.`
                : `Fill in the details to add a new ${labels.singular.toLowerCase()}.`)}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <ManagedFields control={form.control} fields={fields} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
