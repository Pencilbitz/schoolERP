'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import {
  CircleCheck,
  Headset,
  Loader2,
  MessageCircle,
  Paperclip,
  Search,
  Send,
  Ticket,
  Trash2,
} from '@/components/icons';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { PanelEmpty, PortalPanel } from '@/features/parents/portal-panel';
import { TicketStatusChip } from '@/features/helpdesk/components/ticket-chips';
import type { PortalQueue, PortalTicketRow } from '@/features/helpdesk/portal-queries';
import { raiseFamilyTicket, recordFamilyTicketFile } from '@/features/helpdesk/portal-actions';
import { fileSizeLabel, MAX_TICKET_FILE_BYTES, TICKET_FILE_ACCEPT } from '@/features/helpdesk/storage';
import { uploadTicketFiles } from '@/features/helpdesk/upload';
import {
  raiseFamilyTicketSchema,
  type RaiseFamilyTicketInput,
} from '@/features/helpdesk/schema';
import { isTerminalStatus, type TicketStatusOption } from '@/features/helpdesk/vocabulary';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { formatDate } from '@/lib/format';

/**
 * The family's side of the desk.
 *
 * ── Deliberately not the staff screen with fields hidden ───────────────────
 * A parent filling this in at seven in the morning on a phone is answering two
 * questions — what is it about, and what happened — and every other field on the
 * staff form is either the desk's decision (priority, assignee) or already known
 * (the child, from the switcher; the contact details, from their guardian record).
 * Asking again is how a parent of three files it against the wrong child.
 *
 * So there are two fields and a queue picker, and the copy is written for somebody
 * who has never heard the word "ticket".
 */
export function FamilyHelpDesk({
  queues,
  tickets,
  statuses,
  childName,
  canRaise,
  readOnlyReason,
  schoolId,
}: {
  queues: PortalQueue[];
  tickets: PortalTicketRow[];
  statuses: readonly TicketStatusOption[];
  childName: string;
  canRaise: boolean;
  /** Why the form is absent, when it is — a closed year, or a grant not given. */
  readOnlyReason: string | null;
  /** The tenant, for the storage path an attachment is written to. */
  schoolId: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [lens, setLens] = useState<'all' | 'waiting' | 'answered' | 'closed'>('all');
  const [query, setQuery] = useState('');

  // The app's three figures: nobody has written back yet, somebody has, and
  // it is finished — asked of the school's own status row, never the word.
  const lensOf = (ticket: PortalTicketRow) =>
    isTerminalStatus(ticket.status, statuses)
      ? ('closed' as const)
      : ticket.replyCount > 0
        ? ('answered' as const)
        : ('waiting' as const);
  const needle = query.trim().toLowerCase();
  const matches = (ticket: PortalTicketRow) =>
    !needle ||
    [ticket.ticketNo, ticket.subject, ticket.queueName ?? '', ticket.categoryName ?? '', ticket.aboutChild ?? '']
      .some((text) => text.toLowerCase().includes(needle));
  const searched = tickets.filter(matches);
  const shown = searched
    .filter((ticket) => lens === 'all' || lensOf(ticket) === lens)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const pickFiles = (chosen: FileList | null) => {
    if (!chosen) return;
    // Appended rather than replaced: a file input reports only the last pick.
    setFiles((held) => [...held, ...Array.from(chosen)]);
    if (fileInput.current) fileInput.current.value = '';
  };

  const form = useForm<RaiseFamilyTicketInput>({
    resolver: zodResolver(raiseFamilyTicketSchema),
    defaultValues: { subject: '', description: '', queue_id: '', category_id: '' },
  });

  const queueId = form.watch('queue_id');
  const queue = queues.find((entry) => entry.id === queueId) ?? null;

  const submit = (values: RaiseFamilyTicketInput) => {
    start(async () => {
      const result = await raiseFamilyTicket(values);
      const data = handleActionResult(form, result, {
        successMessage: 'Sent. The school will come back to you here.',
      });
      if (!data) return;

      /*
       * The files go up AFTER the request exists: the storage path carries the
       * ticket id, which is what 0548's policy reads. A file that fails does not
       * unsend the request — the parent is told which, and can add it from the
       * conversation.
       */
      if (files.length > 0) {
        setUploading(true);
        const outcome = await uploadTicketFiles(files, {
          schoolId,
          ticketId: data.id,
          record: async (input) => {
            const recorded = await recordFamilyTicketFile(input);
            return { ok: recorded.ok, error: recorded.ok ? undefined : recorded.error };
          },
        });
        setUploading(false);
        for (const problem of outcome.problems) toast.error(problem);
      }

      form.reset({ subject: '', description: '', queue_id: '', category_id: '' });
      setFiles([]);
      setOpen(false);
      router.push(`/parent/helpdesk/${data.id}`);
    });
  };

  return (
    <div className="space-y-4">
      {canRaise ? (
        <PortalPanel
          tone="amber"
          icon={Headset}
          title="Ask the school something"
          hint={`A question, a request or a complaint about ${childName}. The office answers here.`}
          actions={
            !open ? (
              <Button type="button" size="sm" onClick={() => setOpen(true)}>
                <Send className="size-4" aria-hidden />
                New request
              </Button>
            ) : undefined
          }
        >
          {open ? (
            <Form {...form}>
              <form onSubmit={form.handleSubmit(submit)} className="space-y-3">
                <SelectField
                  control={form.control}
                  name="queue_id"
                  label="What is it about?"
                  required
                  options={queues.map((entry) => ({ value: entry.id, label: entry.name }))}
                  description={queue?.description ?? 'This decides who at the school reads it.'}
                  onValueChange={() => form.setValue('category_id', 'none')}
                />

                {queue && queue.categories.length > 0 && (
                  <SelectField
                    control={form.control}
                    name="category_id"
                    label="More precisely (optional)"
                    options={queue.categories.map((category) => ({
                      value: category.id,
                      label: category.label,
                    }))}
                    allowClear
                    clearLabel="Not sure"
                  />
                )}

                <TextField
                  control={form.control}
                  name="subject"
                  label="In one line"
                  required
                  placeholder="e.g. The school bus has been late all week"
                />

                <TextAreaField
                  control={form.control}
                  name="description"
                  label="What happened?"
                  required
                  rows={5}
                  placeholder="Dates, times and names if you have them, and anything else that will help the office look into it."
                  description="Only the school sees this."
                />

                {/* ── Files, picked now and uploaded the moment the request exists ── */}
                <div className="space-y-2">
                  <p className="text-sm font-medium">Attach a photo or file (optional)</p>
                  <label
                    className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-primary/50 px-3 py-3 text-sm font-semibold text-primary-strong hover:bg-primary/5 ${pending || uploading ? 'pointer-events-none opacity-50' : ''}`}
                  >
                    <Paperclip className="size-4" aria-hidden />
                    {files.length === 0 ? 'Attach a photo or file' : 'Attach another'}
                    <input
                      ref={fileInput}
                      type="file"
                      multiple
                      accept={TICKET_FILE_ACCEPT || undefined}
                      aria-label="Choose files"
                      className="sr-only"
                      onChange={(event) => pickFiles(event.target.files)}
                      disabled={pending || uploading}
                    />
                  </label>
                  <p className="text-xs text-muted-foreground">
                    Any kind of file, up to {Math.round(MAX_TICKET_FILE_BYTES / (1024 * 1024))} MB
                    each — a photograph, a scan of a bill, a voice note.
                  </p>
                  {files.length > 0 && (
                    <ul className="divide-y rounded-xl border">
                      {files.map((file, index) => (
                        <li key={`${file.name}-${index}`} className="flex items-center gap-3 px-3 py-2">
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

                <div className="flex flex-wrap gap-2">
                  <Button type="submit" size="sm" disabled={pending || uploading}>
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <Send className="size-4" aria-hidden />
                    )}
                    {uploading ? 'Attaching…' : pending ? 'Sending…' : 'Send to the school'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setOpen(false);
                      setFiles([]);
                      form.reset();
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            </Form>
          ) : (
            <p className="text-sm text-muted-foreground">
              {queues.length === 0
                ? 'The school is not taking requests through the portal at the moment. Please ring the office.'
                : `Tap New request. Anything about ${childName} — fees, the bus, homework, or something that needs putting right.`}
            </p>
          )}
        </PortalPanel>
      ) : (
        readOnlyReason && (
          <PortalPanel tone="slate" icon={Headset} title="Ask the school something">
            <p className="text-sm text-muted-foreground">{readOnlyReason}</p>
          </PortalPanel>
        )
      )}

      <PortalPanel
        tone="sky"
        icon={MessageCircle}
        title="Your requests"
        hint="Everything this login has sent the school, newest first."
        footer={
          tickets.length > 0
            ? `${tickets.length} request${tickets.length === 1 ? '' : 's'} in all.`
            : undefined
        }
      >
        {tickets.length === 0 ? (
          <PanelEmpty>
            Nothing yet. Anything you send the school will appear here with its answer.
          </PanelEmpty>
        ) : (
          <div className="space-y-3">
            {tickets.length > 3 && (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  aria-label="Search your requests"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search your requests"
                  className="h-11 rounded-2xl pl-10"
                />
              </div>
            )}

            {/* The segmented tabs, each with its count — the app's row. */}
            <div className="grid grid-cols-4 gap-1 rounded-2xl bg-muted/60 p-1" role="tablist">
              {(
                [
                  ['all', 'All'],
                  ['waiting', 'Waiting'],
                  ['answered', 'Answered'],
                  ['closed', 'Closed'],
                ] as const
              ).map(([key, label]) => {
                const count =
                  key === 'all' ? searched.length : searched.filter((t) => lensOf(t) === key).length;
                const active = lens === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setLens(key)}
                    className={`rounded-xl px-2 py-1.5 text-center transition-colors ${
                      active
                        ? 'border border-border bg-card text-primary-strong shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <span className="block text-xs font-semibold">{label}</span>
                    <span className="block text-[11px] tabular-nums">{count}</span>
                  </button>
                );
              })}
            </div>

            {shown.length === 0 ? (
              <PanelEmpty>Nothing matches. Try another word or another tab.</PanelEmpty>
            ) : (
              <ul className="divide-y overflow-hidden rounded-2xl border">
                {shown.map((ticket) => {
                  const state = lensOf(ticket);
                  const Tile =
                    state === 'closed' ? CircleCheck : state === 'answered' ? MessageCircle : Ticket;
                  return (
                    <li key={ticket.id}>
                      <Link
                        href={`/parent/helpdesk/${ticket.id}`}
                        className="flex gap-3 px-3.5 py-3 transition-colors hover:bg-accent/30"
                      >
                        <span
                          className={`mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-2xl ${
                            state === 'closed'
                              ? 'bg-muted text-muted-foreground'
                              : state === 'answered'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                          aria-hidden
                        >
                          <Tile className="size-5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <span
                              className={`min-w-0 flex-1 truncate text-sm ${
                                state === 'closed'
                                  ? 'font-medium text-muted-foreground'
                                  : 'font-semibold'
                              }`}
                            >
                              {ticket.subject}
                            </span>
                            <span className="shrink-0 text-[11px] text-muted-foreground">
                              {formatDate(ticket.updatedAt)}
                            </span>
                          </span>
                          <span className="mt-0.5 block truncate text-xs font-medium text-primary-strong">
                            {[
                              ticket.ticketNo,
                              ticket.queueName,
                              /* Which child, on the rows that have one. The list is
                                 NOT filtered to the active child — a family's
                                 correspondence is one thread of conversation. */
                              ticket.aboutChild,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          <span className="mt-1.5 flex items-center gap-2">
                            <TicketStatusChip status={ticket.status} statuses={statuses} />
                            <span className="ml-auto text-[11px] text-muted-foreground">
                              {ticket.replyCount > 0 ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-primary-subtle px-2 py-0.5 font-semibold text-primary-subtle-foreground">
                                  <MessageCircle className="size-3" aria-hidden />
                                  {ticket.replyCount}
                                </span>
                              ) : (
                                'Waiting'
                              )}
                            </span>
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </PortalPanel>
    </div>
  );
}
