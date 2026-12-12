'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { CircleCheck, Loader2, Pencil, Plus, Trash2 } from '@/components/icons';
import { FieldGroup, TextField } from '@/components/shared/form-fields';
import { Tickable } from '@/components/shared/board-atoms';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { TicketStatusChip } from '@/features/helpdesk/components/ticket-chips';
import { deleteTicketStatus, saveTicketStatus } from '@/features/helpdesk/config-actions';
import { saveStatusSchema, slugify, type SaveStatusInput } from '@/features/helpdesk/schema';
import type { TicketStatusOption } from '@/features/helpdesk/vocabulary';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The lifecycle every ticket in the school moves through.
 *
 * ── The two flags are the only thing code reads ────────────────────────────
 * Everything else here — the name, the colour, the order — is presentation. The
 * behaviour lives in `is_default` (what a ticket is raised in, exactly one) and
 * `is_terminal` (finished: pinned to 100%, out of the open counts, and leaving it
 * counts as a reopen). Both are explained on the row rather than in a tooltip,
 * because an administrator ticking "finished here" on a status called "With
 * Accounts" has just taken every such ticket off the open board.
 *
 * ── Colours come from a fixed set ──────────────────────────────────────────
 * Not a colour picker. Six presets, so nobody chooses a pale yellow that is
 * unreadable on the chip's tinted background, and so a school's board does not end
 * up with three nearly identical greens that mean different things.
 */

/** Chosen to be distinguishable from each other, and legible tinted at 8%. */
const COLOURS = [
  { value: '#2563eb', label: 'Blue' },
  { value: '#0891b2', label: 'Teal' },
  { value: '#f59e0b', label: 'Amber' },
  { value: '#8b5cf6', label: 'Violet' },
  { value: '#16a34a', label: 'Green' },
  { value: '#dc2626', label: 'Red' },
  { value: '#475569', label: 'Slate' },
] as const;

export function StatusManager({ statuses }: { statuses: TicketStatusOption[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const terminalCount = statuses.filter((status) => status.isTerminal).length;
  const liveCount = statuses.filter((status) => status.isActive && !status.isTerminal).length;

  return (
    <section className="surface-card overflow-hidden">
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-gradient-to-br from-emerald-50/90 to-transparent px-4 py-3 dark:from-emerald-500/10">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200"
          aria-hidden
        >
          <CircleCheck className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold tracking-tight">Statuses</h2>
          <p className="text-xs text-muted-foreground">
            The words your desk uses, in the order a ticket moves through them.
          </p>
        </div>
        {!creating && (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setCreating(true);
              setEditing(null);
            }}
          >
            <Plus className="size-4" aria-hidden />
            New status
          </Button>
        )}
      </header>

      {/*
        Two warnings, and both describe a desk that cannot work. Shown above the
        list rather than as a toast on save, because either one is a state the
        school is currently IN rather than an action that just failed.
      */}
      {(terminalCount === 0 || liveCount === 0) && (
        <div className="border-b border-border bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700 dark:text-amber-300">
          {terminalCount === 0 && (
            <p>
              No status is marked <strong>finished here</strong>, so no ticket can ever
              be closed and the open count will only grow.
            </p>
          )}
          {liveCount === 0 && (
            <p>
              Every switched-on status is marked finished, so a new ticket is complete
              the moment it is raised.
            </p>
          )}
        </div>
      )}

      {creating && (
        <div className="border-b border-border bg-muted/20 p-4">
          <StatusForm
            nextSortOrder={(statuses.at(-1)?.sortOrder ?? 0) + 10}
            onDone={() => setCreating(false)}
            onCancel={() => setCreating(false)}
          />
        </div>
      )}

      <ul className="divide-y">
        {statuses.map((status) =>
          editing === status.id ? (
            <li key={status.id} className="bg-muted/20 p-4">
              <StatusForm
                status={status}
                nextSortOrder={status.sortOrder}
                onDone={() => setEditing(null)}
                onCancel={() => setEditing(null)}
              />
            </li>
          ) : (
            <StatusRow
              key={status.id}
              status={status}
              statuses={statuses}
              onEdit={() => {
                setEditing(status.id);
                setCreating(false);
              }}
            />
          ),
        )}
      </ul>
    </section>
  );
}

function StatusRow({
  status,
  statuses,
  onEdit,
}: {
  status: TicketStatusOption;
  statuses: TicketStatusOption[];
  onEdit: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const remove = () => {
    start(async () => {
      const result = await deleteTicketStatus(status.id);
      const data = handleActionResult(result, {
        successMessage: undefined,
      });
      if (data) {
        /*
         * Two different outcomes, and the difference matters to whoever pressed
         * the button: a status with tickets in it is switched OFF rather than
         * deleted, because deleting it is a one-way door for those tickets.
         */
        const { toast } = await import('sonner');
        if (data.deleted) toast.success(`${status.name} removed.`);
        else
          toast.success(
            `${status.name} is in use, so it was switched off instead. Tickets already in it keep it.`,
          );
        router.refresh();
      }
    });
  };

  return (
    <li className={cn('px-4 py-3', !status.isActive && 'opacity-60')}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <p className="flex flex-wrap items-center gap-2">
            <TicketStatusChip status={status.slug} statuses={statuses} />
            <span className="font-mono text-[11px] text-muted-foreground">{status.slug}</span>
            {!status.isActive && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                switched off
              </span>
            )}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
            {status.isDefault && (
              <span className="font-medium text-foreground">tickets are raised here</span>
            )}
            {status.isTerminal ? (
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                finished here
              </span>
            ) : (
              <span>at least {status.progressFloor}% complete</span>
            )}
            <span>order {status.sortOrder}</span>
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button type="button" size="sm" variant="ghost" onClick={onEdit}>
            <Pencil className="size-3.5" aria-hidden />
            Edit
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-destructive"
            onClick={remove}
            disabled={pending || status.isDefault}
            title={
              status.isDefault
                ? 'This is where tickets are raised. Make another status the default first.'
                : 'Remove, or switch off if tickets are sitting in it'
            }
          >
            {pending ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <Trash2 className="size-3.5" aria-hidden />
            )}
          </Button>
        </div>
      </div>
    </li>
  );
}

function StatusForm({
  status,
  nextSortOrder,
  onDone,
  onCancel,
}: {
  status?: TicketStatusOption;
  nextSortOrder: number;
  onDone: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const form = useForm<SaveStatusInput>({
    resolver: zodResolver(saveStatusSchema),
    defaultValues: {
      id: status?.id ?? 'none',
      slug: status?.slug ?? '',
      name: status?.name ?? '',
      color: status?.color ?? '#2563eb',
      is_default: status?.isDefault ?? false,
      is_terminal: status?.isTerminal ?? false,
      progress_floor: status?.progressFloor ?? 0,
      sort_order: status?.sortOrder ?? nextSortOrder,
      is_active: status?.isActive ?? true,
    },
  });

  const isTerminal = form.watch('is_terminal');
  const isDefault = form.watch('is_default');
  const isActive = form.watch('is_active');
  const colour = form.watch('color');

  const submit = (values: SaveStatusInput) => {
    start(async () => {
      const result = await saveTicketStatus(values);
      handleActionResult(form, result, {
        successMessage: status ? 'Status updated.' : 'Status added.',
      });
      if (result.ok) {
        onDone();
        router.refresh();
      }
    });
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(submit)} className="space-y-3">
        <FieldGroup columns={3}>
          <TextField
            control={form.control}
            name="name"
            label="Name"
            required
            placeholder="e.g. Waiting on Vendor"
          />
          <div className="space-y-1">
            <TextField
              control={form.control}
              name="slug"
              label="Code"
              required
              placeholder="waiting_on_vendor"
              description="Stored on every ticket. Renaming the status is safe, but changing this is not."
            />
            {!status && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-[11px]"
                onClick={() =>
                  form.setValue('slug', slugify(form.getValues('name') ?? ''), {
                    shouldValidate: true,
                    shouldDirty: true,
                  })
                }
              >
                Use the name
              </Button>
            )}
          </div>
          <TextField
            control={form.control}
            name="sort_order"
            label="Order"
            type="number"
            description="Its position in every dropdown and on the dashboard."
          />
        </FieldGroup>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Colour</p>
          <div className="flex flex-wrap gap-1.5">
            {COLOURS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() =>
                  form.setValue('color', option.value, { shouldDirty: true })
                }
                aria-label={option.label}
                aria-pressed={colour === option.value}
                className={cn(
                  'size-7 rounded-md border-2 transition-transform',
                  colour === option.value
                    ? 'border-foreground scale-110'
                    : 'border-transparent hover:scale-105',
                )}
                // The swatch's own colour is the value, which Tailwind cannot
                // generate a class for — it has never seen these strings.
                style={{ backgroundColor: option.value }}
              />
            ))}
          </div>
        </div>

        <div className="grid gap-1 sm:grid-cols-3">
          <Tickable
            on={isDefault}
            onToggle={() => form.setValue('is_default', !isDefault, { shouldDirty: true })}
          >
            <span className="min-w-0">
              <span className="block text-sm">Tickets are raised here</span>
              <span className="block text-[11px] text-muted-foreground">
                Only one status can be this. Saving moves it.
              </span>
            </span>
          </Tickable>

          <Tickable
            on={isTerminal}
            onToggle={() => form.setValue('is_terminal', !isTerminal, { shouldDirty: true })}
          >
            <span className="min-w-0">
              <span className="block text-sm">Finished here</span>
              <span className="block text-[11px] text-muted-foreground">
                Out of the open counts, pinned to 100%. Leaving it is a reopen.
              </span>
            </span>
          </Tickable>

          <Tickable
            on={isActive}
            onToggle={() => form.setValue('is_active', !isActive, { shouldDirty: true })}
          >
            <span className="min-w-0">
              <span className="block text-sm">Offered in the dropdown</span>
              <span className="block text-[11px] text-muted-foreground">
                Switch off to retire it. Tickets already in it stay put.
              </span>
            </span>
          </Tickable>
        </div>

        {!isTerminal && (
          <TextField
            control={form.control}
            name="progress_floor"
            label="At least this complete (%)"
            type="number"
            min={0}
            max={100}
            description="A ticket moved here cannot read below this. The agent's own higher number always wins."
          />
        )}
        {isTerminal && (
          <p className="text-xs text-muted-foreground">
            A finished status is 100% complete by definition, so there is no floor to
            set.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {status ? 'Save status' : 'Add status'}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Form>
  );
}
