'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ColumnDef } from '@tanstack/react-table';
import {
  AlertTriangle,
  FileText,
  Layers,
  ListChecks,
  Loader2,
  Pencil,
  Plus,
  Trash2,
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
import { Form, FormControl, FormField, FormItem, FormLabel } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataTable } from '@/components/shared/data-table';
import { SwitchField, TextField } from '@/components/shared/form-fields';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/result';
import {
  documentChecklistSchema,
  type DocumentChecklistInput,
} from '@/lib/documents/checklist-schema';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * One line of a document checklist, whichever of the two masters it lives in.
 *
 * A structural type rather than either row type: `admission_documents` and
 * `student_document_types` are the same four decisions asked about applicants
 * and about enrolled children, and 0253 kept them the same shape on purpose so
 * that a school which has learnt one screen has learnt both. This is that
 * sameness written down where the screen can use it.
 */
export interface DocumentChecklistRecord {
  id: string;
  name: string;
  is_required: boolean;
  class_names: string[];
  sort_order: number;
}

/** The words that differ between the two lists. Everything else is shared. */
export interface DocumentChecklistCopy {
  /** "Add document" — the button, and the empty state's call to action. */
  addLabel: string;
  dialogDescription: string;
  emptyTitle: string;
  emptyDescription: string;
  /** What survives a delete, said plainly on the confirm. */
  deleteDescription: string;
  namePlaceholder: string;
  /** What flagging one as required actually does on the screen that reads it. */
  requiredDescription: string;
  /** Who this is collected from — "every applicant", "every child". */
  everyScopeDescription: string;
}

/**
 * A document checklist, edited.
 *
 * Shared by Settings → Admission documents and Settings → Student documents.
 * Written once because the two screens are the same screen: 0253 split the
 * master in two so the two lists could be maintained by different people under
 * different grants, not so this file could be maintained twice.
 */
export function DocumentChecklistManager({
  documents,
  classNames,
  canEdit,
  copy,
  onCreate,
  onUpdate,
  onDelete,
}: {
  documents: DocumentChecklistRecord[];
  classNames: string[];
  canEdit: boolean;
  copy: DocumentChecklistCopy;
  onCreate: (input: unknown) => Promise<ActionResult<{ id: string }>>;
  onUpdate: (id: string, input: unknown) => Promise<ActionResult<null>>;
  onDelete: (id: string) => Promise<ActionResult<null>>;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ open: boolean; record: DocumentChecklistRecord | null }>({
    open: false,
    record: null,
  });

  /**
   * The three numbers a registrar wants before reading a single row: how long
   * the checklist is, how much of it will actually block a file, and how much
   * of it is class-specific rather than universal.
   */
  const required = documents.filter((row) => row.is_required).length;
  const scoped = documents.filter((row) => row.class_names.length > 0).length;

  const columns = useMemo<ColumnDef<DocumentChecklistRecord, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Document',
        meta: 'Document',
        cell: ({ row }) => (
          <div className="flex items-center gap-2.5">
            <span
              className={cn(
                'flex size-8 shrink-0 items-center justify-center rounded-md ring-1',
                row.original.is_required
                  ? 'bg-warning-subtle text-warning-strong ring-warning/30'
                  : 'bg-muted text-muted-foreground ring-border',
              )}
              aria-hidden
            >
              <FileText className="size-4" />
            </span>
            <span className="font-medium">{row.original.name}</span>
          </div>
        ),
      },
      {
        id: 'scope',
        header: 'Applies to',
        meta: 'Applies to',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.class_names.length === 0 ? (
            /* A badge rather than grey text: "every class" is a real answer
               about scope, and rendering it as absence made it read like a
               field somebody had forgotten to fill in. */
            <Badge variant="info" className="font-normal">
              <Layers className="size-3" aria-hidden />
              Every class
            </Badge>
          ) : (
            <div className="flex flex-wrap gap-1">
              {row.original.class_names.slice(0, 4).map((name) => (
                <Badge key={name} variant="outline" className="font-normal">
                  {name}
                </Badge>
              ))}
              {row.original.class_names.length > 4 && (
                <Badge variant="secondary" className="font-normal">
                  +{row.original.class_names.length - 4}
                </Badge>
              )}
            </div>
          ),
      },
      {
        accessorKey: 'is_required',
        header: 'Required',
        meta: 'Required',
        cell: ({ row }) =>
          row.original.is_required ? (
            /* Amber, because required is the one that will hold something up —
               and amber is this product's attention colour (§7.4). It was grey
               `secondary` next to grey "Optional", which is two ways of saying
               nothing. */
            <Badge variant="warning">
              <AlertTriangle className="size-3" aria-hidden />
              Required
            </Badge>
          ) : (
            <span className="text-sm text-muted-foreground">Optional</span>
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
                    aria-label={`Edit ${row.original.name}`}
                  >
                    <Pencil className="size-3.5" aria-hidden />
                  </Button>
                  <ConfirmDialog
                    trigger={
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8 text-destructive"
                        aria-label={`Delete ${row.original.name}`}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    }
                    title={`Delete “${row.original.name}”?`}
                    description={copy.deleteDescription}
                    confirmLabel="Delete"
                    destructive
                    onConfirm={async () => {
                      toastResult(await onDelete(row.original.id), 'Document deleted.');
                      router.refresh();
                    }}
                  />
                </div>
              ),
            } satisfies ColumnDef<DocumentChecklistRecord, unknown>,
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit],
  );

  return (
    <div className="space-y-5">
      {documents.length > 0 && (
        <div className="grid grid-cols-3 2xl:grid-fill-3 gap-px overflow-hidden rounded-lg border border-border bg-border">
          <Stat icon={ListChecks} label="On the checklist" value={documents.length} tone="plain" />
          <Stat icon={AlertTriangle} label="Required" value={required} tone="warning" />
          <Stat icon={Layers} label="Class-specific" value={scoped} tone="info" />
        </div>
      )}

      <DataTable
        columns={columns}
        data={documents}
        searchPlaceholder="Search documents…"
        emptyTitle={copy.emptyTitle}
        emptyDescription={copy.emptyDescription}
        emptyAction={
          canEdit ? (
            <Button onClick={() => setDialog({ open: true, record: null })}>
              <Plus className="size-4" aria-hidden />
              {copy.addLabel}
            </Button>
          ) : undefined
        }
        toolbar={
          canEdit
            ? () => (
                <Button size="sm" onClick={() => setDialog({ open: true, record: null })}>
                  <Plus className="size-4" aria-hidden />
                  {copy.addLabel}
                </Button>
              )
            : undefined
        }
        getRowId={(row) => row.id}
      />

      <DocumentDialog
        key={dialog.record?.id ?? (dialog.open ? 'new' : 'closed')}
        open={dialog.open}
        record={dialog.record}
        classNames={classNames}
        copy={copy}
        onCreate={onCreate}
        onUpdate={onUpdate}
        onClose={() => setDialog({ open: false, record: null })}
      />
    </div>
  );
}

/** One cell of the summary strip. Hairline-separated, per §7.1. */
function Stat({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: AppIcon;
  label: string;
  value: number;
  tone: 'plain' | 'warning' | 'info';
}) {
  const chip = {
    plain: 'bg-muted text-muted-foreground ring-border',
    warning: 'bg-warning-subtle text-warning-strong ring-warning/30',
    info: 'bg-info-subtle text-info-strong ring-info/25',
  }[tone];

  return (
    <div className="flex items-center gap-2.5 bg-card px-3 py-2.5">
      <span
        className={cn('flex size-8 shrink-0 items-center justify-center rounded-md ring-1', chip)}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="text-base font-semibold leading-none tabular-nums">{value}</p>
        <p className="truncate text-xs text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The dialog                                                                  */
/* -------------------------------------------------------------------------- */

function DocumentDialog({
  open,
  record,
  classNames,
  copy,
  onCreate,
  onUpdate,
  onClose,
}: {
  open: boolean;
  record: DocumentChecklistRecord | null;
  classNames: string[];
  copy: DocumentChecklistCopy;
  onCreate: (input: unknown) => Promise<ActionResult<{ id: string }>>;
  onUpdate: (id: string, input: unknown) => Promise<ActionResult<null>>;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<DocumentChecklistInput>({
    resolver: zodResolver(documentChecklistSchema),
    values: {
      name: record?.name ?? '',
      is_required: record?.is_required ?? false,
      class_names: record?.class_names ?? [],
      sort_order: record?.sort_order ?? 0,
    },
  });

  /**
   * "Every class" is stored as an EMPTY list, so the two states the user picks
   * between are not both representable while they are still choosing.
   *
   * Without this, unticking the last class silently flips the document back to
   * every class — the opposite of what the click meant. Holding the intent in
   * local state lets the picker stay open on nothing chosen, and the form warns
   * rather than quietly reinterpreting it.
   */
  const [scoped, setScoped] = useState((record?.class_names.length ?? 0) > 0);
  const [filter, setFilter] = useState('');

  const [name, isRequired, picked] = useWatch({
    control: form.control,
    name: ['name', 'is_required', 'class_names'],
  });
  const chosen = picked ?? [];

  const shown = classNames.filter((row) =>
    row.toLowerCase().includes(filter.trim().toLowerCase()),
  );

  function toggle(className: string) {
    const next = new Set(chosen);
    if (next.has(className)) next.delete(className);
    else next.add(className);
    form.setValue('class_names', [...next], { shouldDirty: true });
  }

  function chooseEveryClass() {
    setScoped(false);
    form.setValue('class_names', [], { shouldDirty: true });
  }

  function onSubmit(values: DocumentChecklistInput) {
    startTransition(async () => {
      const result = record ? await onUpdate(record.id, values) : await onCreate(values);
      if (handleActionResult(form, result, { successMessage: 'Document saved.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{record ? 'Edit document' : copy.addLabel}</DialogTitle>
          <DialogDescription>{copy.dialogDescription}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            {/* The row as it will appear on the checklist. A settings screen
                that describes something rendered elsewhere should show the
                something, not only the fields that produce it. */}
            <div className="flex items-center gap-2.5 rounded-lg border border-border bg-surface/60 px-3 py-2.5">
              <span
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-md ring-1',
                  isRequired
                    ? 'bg-warning-subtle text-warning-strong ring-warning/30'
                    : 'bg-muted text-muted-foreground ring-border',
                )}
                aria-hidden
              >
                <FileText className="size-4" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {name?.trim() || 'Document name'}
              </span>
              {isRequired ? (
                <Badge variant="warning">
                  <AlertTriangle className="size-3" aria-hidden />
                  Required
                </Badge>
              ) : (
                <span className="text-xs text-muted-foreground">Optional</span>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
              <TextField
                control={form.control}
                name="name"
                label="Document name"
                placeholder={copy.namePlaceholder}
                required
              />
              <TextField
                control={form.control}
                name="sort_order"
                label="Order"
                type="number"
                min={0}
                description="On the list"
              />
            </div>

            <SwitchField
              control={form.control}
              name="is_required"
              label="Required"
              description={copy.requiredDescription}
            />

            <FormField
              control={form.control}
              name="class_names"
              render={() => (
                <FormItem className="space-y-2.5 rounded-lg border border-border p-3">
                  <FormLabel>Classes covered</FormLabel>

                  {/* Two states, said out loud. This was a bare list of
                      checkboxes whose empty state silently meant "all", which
                      is the one thing a list of unticked boxes does not look
                      like it means. */}
                  <FormControl>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={scoped ? 'outline' : 'default'}
                        onClick={chooseEveryClass}
                      >
                        <Layers className="size-3.5" aria-hidden />
                        Every class
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={scoped ? 'default' : 'outline'}
                        onClick={() => setScoped(true)}
                        disabled={classNames.length === 0}
                      >
                        Only certain classes
                      </Button>
                    </div>
                  </FormControl>

                  {classNames.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No classes defined yet, so this is collected for everyone.
                    </p>
                  ) : scoped ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {classNames.length > 8 && (
                          <Input
                            value={filter}
                            onChange={(event) => setFilter(event.target.value)}
                            placeholder="Filter classes…"
                            className="h-8 w-40"
                          />
                        )}
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {chosen.length} of {classNames.length} selected
                        </span>
                        {chosen.length > 0 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="ml-auto"
                            onClick={() => form.setValue('class_names', [], { shouldDirty: true })}
                          >
                            Clear
                          </Button>
                        )}
                      </div>

                      {/* Chips rather than a scrolling column of checkboxes:
                          thirteen classes fit in three rows this way, and the
                          selected set is readable without scrolling back. */}
                      <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                        {shown.map((className) => {
                          const on = chosen.includes(className);
                          return (
                            <button
                              key={className}
                              type="button"
                              onClick={() => toggle(className)}
                              aria-pressed={on}
                              className={cn(
                                'rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                on
                                  ? 'bg-primary text-primary-foreground ring-primary'
                                  : 'bg-card text-muted-foreground ring-border hover:bg-accent/40',
                              )}
                            >
                              {className}
                            </button>
                          );
                        })}
                        {shown.length === 0 && (
                          <p className="text-xs text-muted-foreground">No class matches that.</p>
                        )}
                      </div>

                      {chosen.length === 0 && (
                        <p className="flex items-center gap-1.5 text-xs text-warning-strong">
                          <AlertTriangle className="size-3.5" aria-hidden />
                          Nothing chosen, so if saved as is, this is collected for every class.
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">{copy.everyScopeDescription}</p>
                  )}
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save document
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
