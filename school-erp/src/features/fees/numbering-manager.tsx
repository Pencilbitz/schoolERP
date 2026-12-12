'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Archive, ArchiveRestore, Hash, Loader2, Pencil, Plus, Star } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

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
import { FieldGroup, SwitchField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import {
  createFeeSequence,
  archiveFeeSequence,
  restoreFeeSequence,
  updateFeeSequence,
} from '@/features/fees/actions';
import { feeSequenceSchema, type FeeSequenceInput } from '@/features/fees/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { FeeNumberSequenceRow } from '@/types/database';

export interface SequenceUsage {
  sequence: FeeNumberSequenceRow;
  /** Receipt templates drawing from it, by name. */
  templates: string[];
}

/**
 * Receipt series that belong to a DESIGN.
 *
 * ── What a series is for ────────────────────────────────────────────────────
 * A school with a junior and a senior wing numbers them apart so the two
 * offices can reconcile separately; a school taking transport money at another
 * desk wants TPT/0001 to run on its own. One counter for the whole school means
 * either one office's numbers appear in the other's register, or the second
 * series is kept in a paper book — which is where the receipt nobody can find
 * later comes from.
 *
 * ── How a receipt picks one ─────────────────────────────────────────────────
 * Through its template. A receipt template names a series; a receipt printed on
 * that template is numbered from it. That is deliberate rather than a separate
 * setting: "which office issued this" and "what does its paper look like" are
 * the same question, and letting them be answered apart is how a school ends up
 * with senior-wing numbers on junior-wing paper.
 *
 * ── Why this is one panel of the workbench and no longer the whole screen ───
 * Because it answers one of the six questions a school arrives with. A receipt
 * is not the only fee document carrying a number — a challan, a refund voucher
 * and the two fee certificates all do — and this table could never say anything
 * about those. It is rendered by `FeeNumberingWorkbench` beside them, under the
 * one heading that says which of the two wins: this one does, for a receipt
 * printed on a design that names it. The school counter it used to show is the
 * Fee receipt panel above it, so it is not shown twice.
 */
export function TemplateSeriesPanel({
  sequences,
  canEdit,
}: {
  sequences: SequenceUsage[];
  canEdit: boolean;
}) {
  const [dialog, setDialog] = useState<{ open: boolean; record: FeeNumberSequenceRow | null }>({
    open: false,
    record: null,
  });

  const hasDefault = sequences.some((entry) => entry.sequence.is_default);

  return (
    <div className="space-y-2.5">
      {sequences.length === 0 ? (
        <EmptyState
          icon={Hash}
          title="No design series yet"
          description="Until you add one, every receipt is numbered from the fee receipt series, which is what happened before this screen existed."
          className="py-8"
          action={
            canEdit ? (
              <Button size="sm" onClick={() => setDialog({ open: true, record: null })}>
                <Plus className="size-4" aria-hidden />
                New design series
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* A school with series but no default has an unanswered question:
              what numbers a receipt whose design names none. Said here rather
              than discovered when one comes out on the other book. */}
          {!hasDefault && (
            <p className="rounded-md border border-l-2 border-l-info bg-info-subtle/50 px-2.5 py-2 text-xs text-info-strong">
              No design series is marked as the default. So a receipt whose design names
              none is numbered from the fee receipt series instead.
            </p>
          )}

          <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
            {sequences.map(({ sequence, templates }) => (
              <li key={sequence.id} className="flex flex-wrap items-center gap-2.5 bg-card px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[0.8125rem] font-medium">{sequence.name}</span>
                    {sequence.is_default && (
                      <Badge variant="secondary">
                        <Star className="size-3" aria-hidden />
                        Default
                      </Badge>
                    )}
                    {sequence.archived_at && <Badge variant="outline">Retired</Badge>}
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {/* One expression, not two adjacent ones: React puts a
                          comment node between neighbouring expressions, so a
                          number rendered in halves is two text nodes in the
                          DOM — invisible on screen and awkward for anything
                          reading the page. */}
                      {`${sequence.prefix}${String(sequence.next_number).padStart(sequence.padding, '0')} next`}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[0.7rem] leading-snug text-muted-foreground">
                    {templates.length === 0
                      ? sequence.is_default
                        ? 'Used by every receipt design that names no series of its own'
                        : 'No design uses this series yet, so nothing is numbered from it'
                      : `Used by ${templates.join(', ')}`}
                  </p>
                </div>

                {canEdit && (
                  <div className="flex gap-0.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDialog({ open: true, record: sequence })}
                    >
                      <Pencil className="size-3.5" aria-hidden />
                      Edit
                    </Button>
                    <ArchiveSequence sequence={sequence} templates={templates} />
                  </div>
                )}
              </li>
            ))}
          </ul>

          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDialog({ open: true, record: null })}
            >
              <Plus className="size-4" aria-hidden />
              New design series
            </Button>
          )}
        </>
      )}

      <SequenceDialog
        open={dialog.open}
        record={dialog.record}
        onClose={() => setDialog({ open: false, record: null })}
      />
    </div>
  );
}

/**
 * Retiring a run, and putting one back.
 *
 * This was a delete until 0126. What made it dangerous was not the row but the
 * counter on it: `next_number` is the only record of how far the receipt book
 * has got, and a school that deleted a run and carried on issued its next
 * receipt from a counter that had never heard of the ones already printed.
 * Archiving keeps the count and takes the run out of every picker.
 */
function ArchiveSequence({
  sequence,
  templates,
}: {
  sequence: FeeNumberSequenceRow;
  templates: string[];
}) {
  const router = useRouter();

  if (sequence.archived_at) {
    return (
      <Button
        size="sm"
        variant="ghost"
        onClick={async () => {
          toastResult(await restoreFeeSequence(sequence.id), 'Numbering series restored.');
          router.refresh();
        }}
      >
        <ArchiveRestore className="size-3.5" aria-hidden />
      </Button>
    );
  }

  return (
    <ConfirmDialog
      trigger={
        <Button size="sm" variant="ghost">
          <Archive className="size-3.5" aria-hidden />
        </Button>
      }
      title={`Archive “${sequence.name}”?`}
      description={
        templates.length > 0
          ? `${templates.join(', ')} draw${templates.length === 1 ? 's' : ''} numbers from this series. They keep pointing at it, and it stops being offered for new designs. Where it had got to is kept, so restoring it carries on from the same number.`
          : 'Where this series had reached is kept. So restoring it carries on from the same number, instead of starting again on top of receipts already handed over.'
      }
      confirmLabel="Archive series"
      onConfirm={async () => {
        toastResult(await archiveFeeSequence(sequence.id), 'Numbering series archived.');
        router.refresh();
      }}
    />
  );
}

function SequenceDialog({
  open,
  record,
  onClose,
}: {
  open: boolean;
  record: FeeNumberSequenceRow | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<FeeSequenceInput>({
    resolver: zodResolver(feeSequenceSchema),
    values: {
      name: record?.name ?? '',
      prefix: record?.prefix ?? 'RCP',
      next_number: record?.next_number ?? 1,
      padding: record?.padding ?? 4,
      is_default: record?.is_default ?? false,
    },
  });

  const values = form.watch();
  const padding = Math.min(10, Math.max(1, Number(values.padding) || 4));
  const preview = `${String(values.prefix ?? '')}${String(Number(values.next_number) || 1).padStart(
    padding,
    '0',
  )}`;

  function onSubmit(input: FeeSequenceInput) {
    startTransition(async () => {
      const result = record
        ? await updateFeeSequence(record.id, input)
        : await createFeeSequence(input);
      if (handleActionResult(form, result, { successMessage: 'Numbering series saved.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{record ? 'Edit design series' : 'New design series'}</DialogTitle>
          <DialogDescription>
            Name it after whoever issues it — Main Office, Senior Wing, Transport —
            because that is what somebody checking a register looks for.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField control={form.control} name="name" label="Series name" required />

            <FieldGroup columns={3}>
              <TextField
                control={form.control}
                name="prefix"
                label="Prefix"
                description="Letters, digits, hyphen and slash."
              />
              <TextField control={form.control} name="next_number" label="Next number" type="number" min={1} />
              <TextField control={form.control} name="padding" label="Digits" type="number" min={1} max={10} />
            </FieldGroup>

            <div className="rounded-md border bg-muted/40 p-3">
              <p className="text-sm text-muted-foreground">The next receipt in this series</p>
              <p className="mt-1 font-mono text-lg font-semibold">{preview}</p>
            </div>

            <SwitchField
              control={form.control}
              name="is_default"
              label="Use this series when a design names none"
              description="Only one series per school can be the default. Turning this on removes the default from whichever series had it."
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save series
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
