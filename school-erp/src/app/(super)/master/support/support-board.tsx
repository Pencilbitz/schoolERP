'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { ExternalLink, LifeBuoy, Loader2, Lock, Plus, Save, Send, Star, TriangleAlert } from '@/components/icons';
import { ConsoleEmpty, ConsolePanel } from '@/components/console/console-page';
import { FieldGroup, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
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
import { createTicket, replyToTicket, updateTicket } from '@/features/platform/support/actions';
import {
  createTicketSchema,
  updateTicketSchema,
  type CreateTicketInput,
  type UpdateTicketInput,
} from '@/features/platform/support/schema';
import {
  SLA_HOURS,
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITY_LABELS,
  TICKET_SOURCE_LABELS,
  TICKET_STATUS_LABELS,
  slaState,
  type Ticket,
} from '@/features/platform/support/types';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The queue, and one ticket's conversation.
 *
 * ── An internal note cannot become a reply ────────────────────────────────
 * The two are different buttons that call the same action with a different
 * flag, and the flag lives on the message row — so a note cannot turn into a
 * customer reply through an edit, a resend or a bulk operation later. The
 * composer changes colour and the note renders on a tinted, locked row,
 * because the structural guarantee is worth nothing if somebody still types
 * the wrong thing into the wrong box.
 *
 * ── The clock is time-to-FIRST-REPLY ──────────────────────────────────────
 * A ticket answered in ten minutes and then discussed for a week has met its
 * target. Measuring to resolution instead would mark every long conversation a
 * breach and give everybody a reason to close tickets early, which is the
 * opposite of the behaviour a target is for.
 */
export function SupportBoard({
  tickets,
  schools,
  operators,
  canEdit,
}: {
  tickets: Ticket[];
  schools: { id: string; label: string }[];
  operators: { id: string; label: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [raising, setRaising] = useState(false);
  // By id, so a refresh brings new messages into a ticket already open.
  const [openId, setOpenId] = useState<string | null>(null);
  const open = openId ? (tickets.find((t) => t.id === openId) ?? null) : null;

  // Chats from the app, the web and WhatsApp arrive while the team watches:
  // the queue (and an open ticket) refreshes itself every few seconds.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, 10_000);
    return () => clearInterval(timer);
  }, [router]);

  const live = tickets.filter((t) => t.status === 'open' || t.status === 'pending');
  const done = tickets.filter((t) => t.status === 'resolved' || t.status === 'closed');

  return (
    <>
      <ConsolePanel
        title="Queue"
        hint="Open first, then by priority, then oldest — the order a queue is actually worked."
        module="support"
        flush
        action={
          canEdit ? (
            <Button size="sm" onClick={() => setRaising(true)}>
              <Plus className="size-4" />
              Raise ticket
            </Button>
          ) : undefined
        }
      >
        {live.length === 0 ? (
          <div className="p-5">
            <ConsoleEmpty
              icon={LifeBuoy}
              title="Nothing open"
              description="Tickets raised here or by a school appear in this queue."
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {live.map((t) => (
              <TicketRow key={t.id} ticket={t} onOpen={() => setOpenId(t.id)} />
            ))}
          </ul>
        )}
      </ConsolePanel>

      {done.length > 0 && (
        <ConsolePanel title="Closed" hint="Resolved and closed tickets." module="support" flush>
          <ul className="divide-y divide-border">
            {done.map((t) => (
              <TicketRow key={t.id} ticket={t} onOpen={() => setOpenId(t.id)} />
            ))}
          </ul>
        </ConsolePanel>
      )}

      {raising && <RaiseDialog schools={schools} onClose={() => setRaising(false)} />}
      {open && (
        <TicketDialog
          ticket={open}
          operators={operators}
          canEdit={canEdit}
          onClose={() => setOpenId(null)}
        />
      )}
    </>
  );
}

function TicketRow({ ticket, onOpen }: { ticket: Ticket; onOpen: () => void }) {
  const sla = slaState(ticket);
  const dormant = ticket.status === 'resolved' || ticket.status === 'closed';

  return (
    <li className={cn('p-4 sm:px-5', dormant && 'opacity-60')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {ticket.reference && (
              <code className="text-xs text-muted-foreground">{ticket.reference}</code>
            )}
            <span className="font-medium">{ticket.subject}</span>
            <Badge
              variant={
                ticket.priority === 'urgent'
                  ? 'destructive'
                  : ticket.priority === 'high'
                    ? 'secondary'
                    : 'outline'
              }
            >
              {TICKET_PRIORITY_LABELS[ticket.priority]}
            </Badge>
            <Badge variant="outline">{TICKET_STATUS_LABELS[ticket.status]}</Badge>
            {ticket.source !== 'console' && (
              <Badge variant={ticket.source === 'whatsapp' ? 'success' : 'secondary'}>
                {TICKET_SOURCE_LABELS[ticket.source]}
              </Badge>
            )}
            {ticket.rating !== null && <Stars rating={ticket.rating} />}
            {sla.breached && !dormant && (
              <Badge variant="destructive">
                <TriangleAlert className="size-3" />
                Over target
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {ticket.schoolName ?? 'No school'}
            {ticket.schoolCode ? ` (${ticket.schoolCode})` : ''}
            {ticket.requesterName ? ` · ${ticket.requesterName}` : ''}
            {ticket.requesterRole ? ` (${roleLabel(ticket.requesterRole)})` : ''}
            {ticket.requesterPhone ? ` · ${ticket.requesterPhone}` : ''}
            {pageOf(ticket) ? ` · on ${pageOf(ticket)}` : ''}
            {' · '}
            {TICKET_CATEGORY_LABELS[ticket.category]}
            {' · '}
            {sla.label}
            {ticket.assignedToName ? ` · ${ticket.assignedToName}` : ' · unassigned'}
            {ticket.messages.length > 0 && ` · ${ticket.messages.length} messages`}
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={onOpen}>
          Open
        </Button>
      </div>
    </li>
  );
}

function RaiseDialog({
  schools,
  onClose,
}: {
  schools: { id: string; label: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const form = useForm<CreateTicketInput>({
    resolver: zodResolver(createTicketSchema),
    defaultValues: {
      schoolId: schools[0]?.id ?? '',
      subject: '',
      body: '',
      category: 'other',
      priority: 'normal',
      requesterName: '',
      requesterEmail: '',
    },
  });

  const priority = useWatch({ control: form.control, name: 'priority' });

  function onSubmit(values: CreateTicketInput) {
    start(async () => {
      const created = handleActionResult(form, await createTicket(values), {
        successMessage: 'Ticket raised.',
      });
      if (created) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Raise a ticket</DialogTitle>
          <DialogDescription>
            For something a school told us by phone or email. The description is recorded as THEIR
            words, so the reply clock starts now rather than counting this as an answer.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FieldGroup columns={2}>
              <SelectField
                control={form.control}
                name="schoolId"
                label="School"
                allowClear
                clearLabel="No school"
                options={schools.map((s) => ({ value: s.id, label: s.label }))}
              />
              <SelectField
                control={form.control}
                name="category"
                label="Category"
                required
                options={Object.entries(TICKET_CATEGORY_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
              <SelectField
                control={form.control}
                name="priority"
                label="Priority"
                required
                options={Object.entries(TICKET_PRIORITY_LABELS).map(([value, label]) => ({
                  value,
                  label: `${label} — reply within ${SLA_HOURS[value as keyof typeof SLA_HOURS]}h`,
                }))}
                description={`Target: first reply within ${SLA_HOURS[priority ?? 'normal']} hours.`}
              />
              <TextField control={form.control} name="requesterName" label="Who asked" />
              <TextField
                control={form.control}
                name="requesterEmail"
                label="Their email"
                type="email"
              />
              <TextField
                control={form.control}
                name="subject"
                label="Subject"
                required
                className="sm:col-span-2"
              />
            </FieldGroup>
            <TextAreaField
              control={form.control}
              name="body"
              label="What they said"
              rows={4}
              required
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <LifeBuoy className="size-4" />}
                Raise
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function TicketDialog({
  ticket,
  operators,
  canEdit,
  onClose,
}: {
  ticket: Ticket;
  operators: { id: string; label: string }[];
  canEdit: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [replying, startReply] = useTransition();
  const sla = slaState(ticket);

  const form = useForm<UpdateTicketInput>({
    resolver: zodResolver(updateTicketSchema),
    defaultValues: {
      id: ticket.id,
      status: ticket.status,
      priority: ticket.priority,
      category: ticket.category,
      assignedTo: '',
    },
  });
  const [saving, startSaving] = useTransition();

  function send() {
    startReply(async () => {
      const result = await replyToTicket({ ticketId: ticket.id, body, isInternal: internal });
      toastResult(result, internal ? 'Note added.' : 'Reply sent.');
      if (result.ok) {
        setBody('');
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>
            {ticket.reference ? `${ticket.reference} — ` : ''}
            {ticket.subject}
          </DialogTitle>
          <DialogDescription>
            {ticket.schoolName ?? 'No school'}
            {ticket.requesterName ? ` · ${ticket.requesterName}` : ''}
            {ticket.requesterEmail ? ` · ${ticket.requesterEmail}` : ''}
            {ticket.requesterPhone ? ` · ${ticket.requesterPhone}` : ''}
            {` · ${TICKET_SOURCE_LABELS[ticket.source]}`}
            {' · '}
            {sla.label}
            {!sla.answered && ` against a ${sla.targetHours}h target`}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0 space-y-3">
        <ul className="max-h-96 space-y-3 overflow-y-auto pr-1">
          {ticket.messages.map((m) => (
            <li
              key={m.id}
              className={cn(
                'rounded-md border p-3',
                m.isInternal
                  ? 'border-amber-500/40 bg-amber-500/5'
                  : m.fromSchool
                    ? 'bg-muted/40'
                    : 'border-primary/30 bg-primary-subtle/20',
              )}
            >
              <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                {m.isInternal && (
                  <Badge variant="outline" className="gap-1">
                    <Lock className="size-3" />
                    Internal
                  </Badge>
                )}
                <span className="font-medium text-foreground">
                  {m.fromSchool ? (ticket.requesterName ?? 'The school') : (m.authorName ?? 'Us')}
                </span>
                <span>{formatDateTime(m.createdAt)}</span>
                {m.fromSchool && m.page && <span className="truncate">· on {m.page}</span>}
              </div>
              <p className="whitespace-pre-line text-sm">{m.body}</p>
              {m.whatsappStatus && (
                <p
                  className={cn(
                    'mt-1 text-xs',
                    m.whatsappStatus === 'sent' ? 'text-success-strong' : 'text-warning-strong',
                  )}
                >
                  {m.whatsappStatus === 'sent'
                    ? '✓ Sent to their WhatsApp'
                    : m.whatsappStatus === 'skipped'
                      ? `Not sent yet: ${m.whatsappError ?? ''}`
                      : `WhatsApp refused it: ${m.whatsappError ?? ''}`}
                </p>
              )}
            </li>
          ))}
        </ul>

        {canEdit && (
          <div className="space-y-2 border-t border-border pt-3">
            <textarea
              className={cn(
                'w-full rounded-md border bg-background px-3 py-2 text-sm',
                internal && 'border-amber-500/60 bg-amber-500/5',
              )}
              rows={3}
              placeholder={
                internal
                  ? 'An internal note. The school never sees this.'
                  : ticket.source === 'whatsapp'
                    ? 'A reply — sent to the parent on WhatsApp.'
                    : ticket.source === 'web' || ticket.source === 'app'
                      ? 'A reply — appears in their chat straight away.'
                      : 'A reply to the school.'
              }
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {internal
                  ? 'Stored as internal — excluded from the school’s own view by a database policy, not by this screen.'
                  : 'Visible to the school. The first of these stops the reply clock.'}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant={internal ? 'default' : 'outline'}
                  disabled={replying || body.trim().length === 0}
                  onClick={() => {
                    setInternal(true);
                    // Two buttons, one action, one flag — so the choice is made
                    // at the moment of sending and cannot be changed after.
                    startReply(async () => {
                      const result = await replyToTicket({
                        ticketId: ticket.id,
                        body,
                        isInternal: true,
                      });
                      toastResult(result, 'Note added.');
                      if (result.ok) {
                        setBody('');
                        router.refresh();
                        onClose();
                      }
                    });
                  }}
                >
                  <Lock className="size-4" />
                  Internal note
                </Button>
                <Button
                  size="sm"
                  disabled={replying || body.trim().length === 0}
                  onClick={() => {
                    setInternal(false);
                    send();
                  }}
                >
                  {replying ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  Reply to school
                </Button>
              </div>
            </div>
          </div>
        )}

        </div>
        <TicketDetails ticket={ticket} />
        </div>

        {canEdit && (
          <Form {...form}>
            <form
              className="grid gap-3 border-t border-border pt-3 sm:grid-cols-4"
              onSubmit={form.handleSubmit((values) =>
                startSaving(async () => {
                  const saved = handleActionResult(form, await updateTicket(values), {
                    successMessage: 'Ticket updated.',
                  });
                  if (saved !== undefined) {
                    router.refresh();
                    onClose();
                  }
                }),
              )}
            >
              <SelectField
                control={form.control}
                name="status"
                label="Status"
                options={Object.entries(TICKET_STATUS_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
              <SelectField
                control={form.control}
                name="priority"
                label="Priority"
                options={Object.entries(TICKET_PRIORITY_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
              <SelectField
                control={form.control}
                name="assignedTo"
                label="Assigned to"
                allowClear
                clearLabel="Nobody"
                options={operators.map((o) => ({ value: o.id, label: o.label }))}
              />
              <div className="flex items-end">
                <Button type="submit" size="sm" disabled={saving} className="w-full">
                  {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                  Update
                </Button>
              </div>
            </form>
          </Form>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Who is asking, and where they are (0702)                                    */
/* -------------------------------------------------------------------------- */

const ROLE_LABELS: Record<string, string> = {
  admin: 'School admin',
  super_admin: 'Platform admin',
  teacher: 'Teacher',
  staff: 'Staff',
  accountant: 'Accountant',
  parent: 'Parent',
  student: 'Student',
};

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/** The page or screen they were last on. */
function pageOf(ticket: Ticket): string | null {
  return ticket.context.screen ?? ticket.context.title ?? ticket.context.path ?? null;
}

/** "Chrome on Windows", "SchoolRadar app on Android" — from what the browser said. */
function deviceOf(ticket: Ticket): string | null {
  const c = ticket.context;
  if (c.device) return c.device;
  const ua = c.userAgent ?? '';
  if (!ua) return c.platform ?? null;
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iOS/i.test(ua)
      ? 'iPhone / iPad'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'Mac'
          : /Linux/i.test(ua)
            ? 'Linux'
            : null;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua)
            ? 'Safari'
            : null;
  return [browser, os].filter(Boolean).join(' on ') || null;
}

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5 text-amber-500" aria-label={`${rating} of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn('size-3.5', n <= rating ? 'fill-amber-400' : 'opacity-30')} />
      ))}
    </span>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === '') return null;
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2 py-1 text-xs">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function TicketDetails({ ticket }: { ticket: Ticket }) {
  const c = ticket.context;
  const children = c.children ?? [];
  return (
    <aside className="space-y-3 rounded-lg border bg-muted/30 p-3">
      <section>
        <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Who</h4>
        <dl className="divide-y divide-border/60">
          <Detail label="Name">{ticket.requesterName}</Detail>
          <Detail label="Role">{ticket.requesterRole ? roleLabel(ticket.requesterRole) : null}</Detail>
          <Detail label="School">
            {ticket.schoolName ? (
              <>
                {ticket.schoolName}
                {ticket.schoolCode && <code className="ml-1 rounded bg-muted px-1">{ticket.schoolCode}</code>}
              </>
            ) : null}
          </Detail>
          <Detail label="Phone">
            {ticket.requesterPhone ? (
              <a className="text-primary-strong hover:underline" href={`tel:${ticket.requesterPhone}`}>
                {ticket.requesterPhone}
              </a>
            ) : null}
          </Detail>
          <Detail label="Email">
            {ticket.requesterEmail ? (
              <a className="text-primary-strong hover:underline" href={`mailto:${ticket.requesterEmail}`}>
                {ticket.requesterEmail}
              </a>
            ) : null}
          </Detail>
          <Detail label="Children">
            {children.length
              ? children.map((child) => (
                  <span key={`${child.name}-${child.admissionNo}`} className="block">
                    {child.name}
                    {child.class ? ` · ${child.class}` : ''}
                    {child.admissionNo ? ` · ${child.admissionNo}` : ''}
                  </span>
                ))
              : null}
          </Detail>
        </dl>
      </section>
      <section>
        <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Where</h4>
        <dl className="divide-y divide-border/60">
          <Detail label="Through">{TICKET_SOURCE_LABELS[ticket.source]}</Detail>
          <Detail label="Page">
            {c.screen ?? c.title ?? null}
            {c.path && (
              <span className="block text-muted-foreground">
                {c.url ? (
                  <a className="inline-flex items-center gap-1 hover:underline" href={c.url} target="_blank" rel="noreferrer">
                    {c.path}
                    <ExternalLink className="size-3" />
                  </a>
                ) : (
                  c.path
                )}
              </span>
            )}
          </Detail>
          <Detail label="Device">{deviceOf(ticket)}</Detail>
          <Detail label="App version">{c.appVersion}</Detail>
          <Detail label="Screen">{c.viewport}</Detail>
          <Detail label="Language">{c.language}</Detail>
        </dl>
        {ticket.source === 'console' && !c.path && (
          <p className="text-xs text-muted-foreground">Raised by the team — no page to show.</p>
        )}
      </section>
      {(ticket.rating !== null || ticket.status === 'resolved' || ticket.status === 'closed') && (
        <section>
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Feedback</h4>
          {ticket.rating !== null ? (
            <div className="space-y-1 text-xs">
              <Stars rating={ticket.rating} />
              {ticket.feedback && <p className="italic">“{ticket.feedback}”</p>}
              {ticket.ratedAt && <p className="text-muted-foreground">{formatDateTime(ticket.ratedAt)}</p>}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Not rated yet — they are asked when the chat is closed.</p>
          )}
        </section>
      )}
    </aside>
  );
}
