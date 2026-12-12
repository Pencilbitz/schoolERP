'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Headset, Loader2, Paperclip, Send, Trash2 } from '@/components/icons';
import { toast } from 'sonner';
import {
  FieldGroup,
  SelectField,
  TextAreaField,
  TextField,
  fieldGridClass,
  type Option,
} from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { raiseTicket, recordTicketFile } from '@/features/helpdesk/actions';
import { uploadTicketFiles } from '@/features/helpdesk/upload';
import { fileSizeLabel, MAX_TICKET_FILE_BYTES, TICKET_FILE_ACCEPT } from '@/features/helpdesk/storage';
import { raiseTicketSchema, type RaiseTicketInput } from '@/features/helpdesk/schema';
import { TICKET_PRIORITIES } from '@/features/helpdesk/vocabulary';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export interface RaiseFormQueue {
  id: string;
  label: string;
  description: string | null;
  defaultPriority: 'low' | 'medium' | 'high' | 'urgent';
  /** Whether the caller may hand this one straight to somebody. */
  canAssign: boolean;
}

/**
 * Raising a ticket from the staff desk.
 *
 * ── Two doors on one form ──────────────────────────────────────────────────
 * "I have a problem" and "somebody rang up with a problem" are the same record
 * and not the same act, and the difference is whether the contact details belong
 * to the person filling the form. So there is one toggle at the top rather than
 * two screens: switching it on reveals the caller's details and files the ticket
 * as `office`, which is what makes the desk's own "who raised this" column
 * honest.
 *
 * ── Why the priority defaults from the queue ───────────────────────────────
 * Because the queue is the only thing on this form that knows anything. A school
 * that set Transport's default to High means it; making every reporter choose
 * from four words they have no basis for produces a board where everything is
 * Medium.
 */
export function RaiseTicketForm({
  queues,
  categoriesByQueue,
  staff,
  backHref = '/helpdesk',
  schoolId,
}: {
  queues: RaiseFormQueue[];
  categoriesByQueue: Record<string, Option[]>;
  /** Who a ticket can be handed to. Only rendered where the caller may assign. */
  staff: Option[];
  backHref?: string;
  /** The tenant, for the storage path an attachment is written to. */
  schoolId: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [onBehalf, setOnBehalf] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const form = useForm<RaiseTicketInput>({
    resolver: zodResolver(raiseTicketSchema),
    defaultValues: {
      description: '',
      queue_id: '',
      /*
       * The clearable selects default to '' and NOT to 'none'.
       *
       * `SelectField` resolves its own trigger label — Radix renders an empty
       * trigger on first paint otherwise — and it shows `clearLabel` only when
       * the value is null, undefined or ''. A literal 'none' is none of those and
       * matches no option either, so the label resolved to undefined and the
       * control painted blank: a form that looks half-loaded before anybody has
       * touched it.
       */
      category_id: '',
      priority: 'medium',
      assigned_to: '',
      contact_name: '',
      contact_phone: '',
      contact_email: '',
      on_behalf: false,
    },
  });

  const queueId = form.watch('queue_id');
  const queue = queues.find((q) => q.id === queueId) ?? null;
  const categories = queueId ? (categoriesByQueue[queueId] ?? []) : [];

  const submit = (values: RaiseTicketInput) => {
    start(async () => {
      const result = await raiseTicket({ ...values, on_behalf: onBehalf });
      const data = handleActionResult(form, result, { successMessage: 'Ticket raised.' });
      if (!data) return;

      /*
       * The files go up AFTER the ticket exists, and they have to: an
       * attachment's storage path contains the ticket id, which is what 0548's
       * policy reads to decide who may fetch it. There is no path to write to
       * until there is a ticket.
       *
       * A file that fails does not undo the ticket. It is already raised, the
       * desk can already see it, and the reader is told which file to re-attach
       * rather than losing what they wrote.
       */
      if (files.length > 0) {
        setUploading(true);
        const outcome = await uploadTicketFiles(files, {
          schoolId,
          ticketId: data.id,
          record: async (input) => {
            const recorded = await recordTicketFile(input);
            return { ok: recorded.ok, error: recorded.ok ? undefined : recorded.error };
          },
        });
        setUploading(false);

        for (const problem of outcome.problems) toast.error(problem);
      }

      router.push(`/helpdesk/${data.id}`);
    });
  };

  const pickFiles = (chosen: FileList | null) => {
    if (!chosen) return;
    // Appended rather than replaced: a file input reports only the last pick, so
    // choosing twice would silently drop the first batch.
    setFiles((held) => [...held, ...Array.from(chosen)]);
    if (fileInput.current) fileInput.current.value = '';
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(submit)} className="space-y-4">
        {/* ── 1. Where it goes ───────────────────────────────────────────────
            The queue is asked FIRST because it is the decision everything else
            follows from: it picks the categories, it sets the starting priority,
            it decides who will see this at all, and it is the only field on the
            form whose answer the reporter already knows before they start
            typing. It used to sit under the subject, which made the first thing
            on the page the hardest thing to write. */}
        <section className="surface-card overflow-hidden">
          <header className="flex flex-wrap items-center gap-3 border-b border-border bg-gradient-to-br from-violet-50/90 to-transparent px-4 py-3 dark:from-violet-500/10">
            <span
              className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200"
              aria-hidden
            >
              <Headset className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold tracking-tight">Which desk is this for?</h2>
              <p className="text-xs text-muted-foreground">
                This decides who picks it up and how long they have.
              </p>
            </div>
          </header>

          <div className="space-y-4 p-4">
            <FieldGroup columns={3}>
              <SelectField
                control={form.control}
                name="queue_id"
                label="Queue"
                required
                options={queues.map((q) => ({ value: q.id, label: q.label }))}
                description={queue?.description ?? 'Pick the desk that deals with this.'}
                onValueChange={(value) => {
                  // A category belongs to ONE queue, so it cannot survive a change
                  // of queue — and the priority follows the new queue's own default
                  // rather than keeping the old one's.
                  form.setValue('category_id', 'none');
                  const next = queues.find((q) => q.id === value);
                  if (next) form.setValue('priority', next.defaultPriority);
                }}
              />

              <SelectField
                control={form.control}
                name="category_id"
                label="Category"
                options={categories}
                allowClear
                clearLabel="None"
                disabled={categories.length === 0}
                description={
                  !queueId
                    ? 'Pick a queue first.'
                    : categories.length === 0
                      ? 'This queue has no categories.'
                      : undefined
                }
              />

              <SelectField
                control={form.control}
                name="priority"
                label="Priority"
                required
                options={TICKET_PRIORITIES.map((p) => ({ value: p.value, label: p.label }))}
                description={
                  queue
                    ? `${queue.label} normally starts at ${
                        TICKET_PRIORITIES.find((p) => p.value === queue.defaultPriority)?.label
                      }.`
                    : undefined
                }
              />
            </FieldGroup>
          </div>
        </section>

        {/* ── 2. What is wrong ──────────────────────────────────────────── */}
        <section className="surface-card overflow-hidden">
          <header className="border-b border-border bg-gradient-to-br from-sky-50/90 to-transparent px-4 py-3 dark:from-sky-500/10">
            <h2 className="text-sm font-semibold tracking-tight">What is the problem?</h2>
            <p className="text-xs text-muted-foreground">
              Whoever picks this up will read only what is on this page.
            </p>
          </header>

          <div className="space-y-4 p-4">
            <TextAreaField
              control={form.control}
              name="description"
              label="What is wrong?"
              required
              rows={6}
              placeholder="What happens, when it started, what has been tried."
              description="The first line becomes the ticket's heading on the desk, so open with the point."
            />

            {/* ── Files, picked now and uploaded the moment the ticket exists ── */}
            <div className="space-y-2">
              <p className="text-sm font-medium">Attach a photo or file</p>
              <p className="text-xs text-muted-foreground">
                Optional. Up to {Math.round(MAX_TICKET_FILE_BYTES / (1024 * 1024))} MB each — a
                photograph of the fault, a scan of the bill, the error on the screen.
              </p>

              <input
                ref={fileInput}
                type="file"
                multiple
                accept={TICKET_FILE_ACCEPT}
                aria-label="Choose files"
                className="block w-full text-sm"
                onChange={(event) => pickFiles(event.target.files)}
                disabled={pending || uploading}
              />

              {files.length > 0 && (
                <ul className="divide-y rounded-lg border">
                  {files.map((file, index) => (
                    <li
                      key={`${file.name}-${index}`}
                      className="flex items-center gap-3 px-3 py-2"
                    >
                      <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {fileSizeLabel(file.size)}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="size-7 shrink-0 p-0 text-destructive"
                        onClick={() => setFiles((held) => held.filter((_, i) => i !== index))}
                        aria-label={`Remove ${file.name}`}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* ── 3. Logging somebody else's call ──────────────────────────── */}
        <section className="surface-card overflow-hidden">
          <header className="flex flex-wrap items-center gap-3 border-b border-border bg-gradient-to-br from-amber-50/90 to-transparent px-4 py-3 dark:from-amber-500/10">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold tracking-tight">
                Is this someone else&apos;s decision?
              </h2>
              <p className="text-xs text-muted-foreground">
                {onBehalf
                  ? 'Filed as logged by the office, with the caller’s details below.'
                  : 'Leave this alone and the ticket is filed in your own name.'}
              </p>
            </div>
            {/*
              A plain button, not a Switch inside a label: that combination freezes
              the page in this codebase — the label re-dispatches the click onto
              the control and the two bounce indefinitely.
            */}
            <button
              type="button"
              role="switch"
              aria-checked={onBehalf}
              onClick={() => setOnBehalf((on) => !on)}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                onBehalf
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-border text-muted-foreground hover:bg-accent/40',
              )}
            >
              <span
                className={cn(
                  'size-2 rounded-full',
                  onBehalf ? 'bg-amber-500' : 'bg-muted-foreground/50',
                )}
                aria-hidden
              />
              Logging a call
            </button>
          </header>

          {onBehalf && (
            <div className={cn('p-4', fieldGridClass(3))}>
              <TextField
                control={form.control}
                name="contact_name"
                label="Caller’s name"
                placeholder="Who rang, or who came to the window"
              />
              <TextField control={form.control} name="contact_phone" label="Phone" placeholder="10-digit mobile" />
              <TextField control={form.control} name="contact_email" label="Email" placeholder="Optional" />
            </div>
          )}
        </section>

        {/* ── 4. Hand it straight to somebody ──────────────────────────── */}
        {queue?.canAssign && (
          <section className="surface-card overflow-hidden">
            <div className="p-4">
              <SelectField
                control={form.control}
                name="assigned_to"
                label="Assign it straight to someone (optional)"
                options={staff}
                allowClear
                clearLabel="Leave it for the queue"
                description="If you leave this blank, everyone on the queue is notified instead."
              />
            </div>
          </section>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Send className="size-4" aria-hidden />
            )}
            {uploading ? 'Attaching…' : pending ? 'Raising…' : 'Raise ticket'}
          </Button>
          <Button type="button" variant="ghost" onClick={() => router.push(backHref)}>
            Cancel
          </Button>
          {/*
            Two things said once, where they are about to matter: the reference is
            not something to invent, and files come after the ticket exists —
            because an attachment's storage path contains the ticket id, which is
            what 0548's policy reads to decide who may fetch it.
          */}
          <p className="text-xs text-muted-foreground">
            The ticket number is created for you.
          </p>
        </div>
      </form>
    </Form>
  );
}
