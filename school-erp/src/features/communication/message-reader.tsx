'use client';

import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  CalendarClock,
  MailOpen,
  Loader2,
  Paperclip,
  ShieldCheck,
  Trash2,
  Users,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { dismissNotification } from '@/features/notifications/actions';
import { DeliveryHistoryView } from './delivery-history';
import { NoticeReactions } from './notice-reactions';
import { channelMeta } from './channel-style';
import { classifyFailure } from './failure';
import { describeReason } from './purpose';
import { renderEmailHtml } from './markup';
import { COMMUNICATION_AUDIENCE_LABELS } from './schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The reading view — one message, laid out the way mail is read.
 *
 * ── What decides this layout ──────────────────────────────────────────────
 * A message has a head and a body, and they are read differently. The head is
 * scanned — who, when, on what, to whom — and belongs in a dense band that the
 * eye crosses in one movement. The body is READ, one line after another, and
 * needs a measure narrow enough to find the next line without hunting: hence
 * the reading column, which stops well short of a 1600px monitor's full width.
 *
 * Everything else on the page is subordinate to those two, and sits below
 * rather than beside them — a right rail would steal width from the only part
 * of the page anybody came to read.
 */

export interface ReaderMessage {
  source: 'campaign' | 'log' | 'notification';
  id: string;
  subject: string;
  body: string | null;
  channels: string[];
  status: string;
  sender: string;
  at: string | null;
  scheduledFor: string | null;
  tag: string | null;
  audience: string | null;
  className: string | null;
  section: string | null;
  delivered: number | null;
  failed: number | null;
  attachments: { path: string; name: string; size: number; type: string }[];
  dltTemplateId: string | null;
  error: string | null;
  recipient: string | null;
  provider: string | null;
  providerRef: string | null;
  purpose: string | null;
  unread: boolean;
  href: string | null;
  /**
   * When this person actually read it. Notifications only — an SMS gives no
   * such answer, and an email's open rate is a guess this product does not make.
   */
  readAt: string | null;
  /**
   * Who the address belongs to, resolved at read time.
   *
   * A delivery row saying `9000000002` cannot be checked by anybody. The
   * address is still printed beside the name, because the name is a lookup
   * that may fail — a reassigned number resolves to nobody, and pretending
   * otherwise would be worse than the number alone.
   */
  identity: {
    name: string;
    kind: 'student' | 'parent' | 'staff';
    detail: string | null;
    reference: string | null;
  } | null;
  /** Whether this reader holds `edit` on communication. */
  canManage: boolean;
  /**
   * A published notice's likes and views (0651), drawn under it as on the
   * family board. Null for anything that is not a notice on the board.
   */
  engagement?: { views: number; likes: number; liked: boolean } | null;
}

/** The pill, decided once, from the same rules the list uses. */
function statusPill(message: ReaderMessage): {
  label: string;
  variant: 'success' | 'info' | 'secondary' | 'warning' | 'destructive';
} {
  if (message.source === 'notification') {
    return { label: 'In your inbox', variant: 'info' };
  }
  if (message.status === 'sent') {
    return {
      // On a transport row "sent" means the PROVIDER accepted it, never that a
      // phone buzzed — the distinction the whole delivery history exists to
      // preserve, and it must not be lost in a one-word badge.
      label: message.source === 'log' ? 'Accepted by the provider' : 'Sent',
      variant: 'success',
    };
  }
  if (message.status === 'failed') return { label: 'Failed', variant: 'destructive' };
  if (message.status === 'skipped') return { label: 'Not attempted', variant: 'secondary' };
  if (message.status === 'draft') {
    return message.scheduledFor
      ? { label: 'Scheduled', variant: 'info' }
      : { label: 'Draft', variant: 'secondary' };
  }
  return { label: message.status, variant: 'secondary' };
}

/** "To:" — a sentence, not a column of ids. */
function addressedTo(message: ReaderMessage): string {
  if (message.recipient) return message.recipient;
  if (!message.audience) return 'The people it was addressed to';

  const group =
    COMMUNICATION_AUDIENCE_LABELS[
      message.audience as keyof typeof COMMUNICATION_AUDIENCE_LABELS
    ] ?? message.audience;

  if (message.className) {
    return `${group} — ${message.className}${message.section ? ` ${message.section}` : ''}`;
  }
  return group;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="text-[11px] font-semibold tracking-wide uppercase text-muted-foreground">
        {label}
      </p>
      <div className="text-xs break-words text-foreground">{children}</div>
    </div>
  );
}

export function MessageReader({ message }: { message: ReaderMessage }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pill = statusPill(message);

  /**
   * Clearing one's own copy.
   *
   * A `message_log` row is the school's evidence that a message went out and
   * must survive anyone's tidying. This is one person's copy of a note
   * addressed to them, and removing it leaves that log's record of the very
   * same event intact — which is why it is offered here and refused there.
   */
  function remove() {
    startTransition(async () => {
      if (toastResult(await dismissNotification(message.id), 'Removed from your inbox.')) {
        router.push('/communication');
        router.refresh();
      }
    });
  }
  const failure = classifyFailure(message.status, message.error);

  /**
   * Clearing one's own copy.
   *
   * A `message_log` row is the school's evidence that a message went out and
   * must survive anyone's tidying. This is one person's copy of a note
   * addressed to them, and removing it leaves that log's record of the very
   * same event completely intact — which is why it is offered here and refused
   * three lines further down the page.
   */

  /**
   * Clearing one's own copy.
   *
   * Offered for a notification and nothing else on this page. A `message_log`
   * row is the school's evidence that a message went out — the thing a
   * parent's complaint is settled against — and this is one person's copy of a
   * note addressed to them. Removing it leaves the log's record of the same
   * event completely intact, which is why it is safe here and refused there.
   */

  /**
   * Clearing one's own copy.
   *
   * Offered for a notification and nothing else on this page. A `message_log`
   * row is the school's evidence that a message went out — the thing a
   * parent's complaint is settled against — and this is one person's copy of a
   * note addressed to them. Removing it leaves the log's record of the same
   * event completely intact, which is exactly why it is safe here.
   */

  const facts = [
    /*
     * A read receipt with a TIME on it, and only where one exists.
     *
     * A notification is opened inside this application, so the moment is
     * known exactly. An SMS gives no such answer and an email's "open" is a
     * tracking pixel this product does not ship — inventing a receipt for
     * either would be the one number on this page nobody could defend.
     */
    message.readAt && { label: 'Read', value: formatDateTime(message.readAt) },
    message.identity && {
      label:
        message.identity.kind === 'student'
          ? 'Student'
          : message.identity.kind === 'parent'
            ? 'Parent'
            : 'Employee',
      value: (
        <>
          {message.identity.name}
          {message.identity.reference ? (
            <span className="text-muted-foreground"> · {message.identity.reference}</span>
          ) : null}
        </>
      ),
    },
    message.identity?.detail && {
      // Three different things sit in one field, so the LABEL has to say which:
      // a department for an employee, a class for a child, and for a parent the
      // relation and the child that places them.
      label:
        message.identity.kind === 'staff'
          ? 'Department'
          : message.identity.kind === 'parent'
            ? 'Relation'
            : 'Class',
      value: message.identity.detail,
    },
    // The address is the point of a transport row and noise on a notification,
    // where "You" is not an address anybody dialled.
    message.source !== 'notification' &&
      message.recipient && { label: 'Address used', value: message.recipient },
    message.provider && { label: 'Carried by', value: message.provider },
    message.providerRef && {
      label: 'Gateway reference',
      // The one field here that is not for the school at all — it is what a
      // provider's support desk asks for first, so it is selectable and
      // monospaced rather than prose.
      value: <span className="font-mono text-[11px]">{message.providerRef}</span>,
    },
    message.dltTemplateId && {
      label: 'DLT registration',
      value: <span className="font-mono text-[11px]">{message.dltTemplateId}</span>,
    },
    message.tag && { label: 'Tag', value: message.tag },
    message.scheduledFor && {
      label: 'Scheduled for',
      value: formatDateTime(message.scheduledFor),
    },
  ].filter(Boolean) as { label: string; value: React.ReactNode }[];

  return (
    <div className="space-y-4">
      {/* ── The bar above the message ───────────────────────────────────
          Back on the left, what may be done on the right. Nothing else: a
          reading page with a toolbar is a screen about the toolbar. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" size="sm" asChild className="-ms-2">
          <Link href="/communication">
            <ArrowLeft className="size-4" aria-hidden />
            All messages
          </Link>
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          {message.href && (
            <Button size="sm" variant="outline" asChild>
              <Link href={message.href}>
                Open the record
                <ArrowUpRight className="size-3.5" aria-hidden />
              </Link>
            </Button>
          )}

          {message.source === 'notification' && (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={pending}
              onClick={() => setConfirmDelete(true)}
            >
              {pending ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Trash2 className="size-3.5" aria-hidden />
              )}
              Delete
            </Button>
          )}

          {/*
            Delete, for a notification and nothing else.

            The distinction is not squeamishness about buttons: a `message_log`
            row is the school's evidence that a message went out and must
            survive anyone's tidying, while this is one person's copy of a note
            addressed to them. Removing it leaves the log's record of the same
            event completely intact — which is exactly why it is safe to offer
            here and nowhere else on this page.
          */}
        </div>
      </div>

      {/* ── The message ─────────────────────────────────────────────────── */}
      <article className="overflow-hidden rounded-none border border-border bg-card shadow-xs">
        <header className="space-y-3 border-b border-border/70 px-5 py-4 sm:px-7 sm:py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h1 className="min-w-0 text-lg font-semibold tracking-tight text-balance sm:text-xl">
              {message.subject}
            </h1>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <Badge variant={pill.variant}>{pill.label}</Badge>
              {message.channels.map((channel) => (
                <Badge key={channel} variant="secondary">
                  {channelMeta(channel)?.label ?? channel}
                </Badge>
              ))}
            </div>
          </div>

          {/* The From / To band. An avatar and two lines, like every mail
              client — because "who sent this and who got it" is the question
              asked before the words are read, not after. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-sm font-semibold text-primary-subtle-foreground">
                {message.sender.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-sm font-medium capitalize">
                  {message.sender}
                </span>
                {/*
                  "to Rajesh Agarwal · Father of Nitya Agarwal · LKG A", not
                  "to 9000000002". The number is kept below, in the facts,
                  because the name is a lookup that can fail — a reassigned
                  number resolves to nobody, and a row that quietly showed only
                  a name would then be showing the wrong one.
                */}
                <span className="block truncate text-xs text-muted-foreground">
                  to{' '}
                  {message.identity ? (
                    <>
                      <span className="font-medium text-foreground">
                        {message.identity.name}
                      </span>
                      {message.identity.detail ? ` · ${message.identity.detail}` : ''}
                    </>
                  ) : (
                    addressedTo(message)
                  )}
                </span>
              </span>
            </span>

            <span className="ms-auto flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
              <CalendarClock className="size-3.5" aria-hidden />
              {message.at ? formatDateTime(message.at) : 'Not sent yet'}
            </span>
          </div>
        </header>

        {/* ── The body ──────────────────────────────────────────────────
            Rendered through the same function that builds the email, so what
            is on this screen is what the family received — including the
            bullets and the bold. `markup.ts` escapes first and applies its
            markers to the escaped string, so there is no input that can
            produce a tag it did not write; that property is what makes this
            safe to set as HTML and is asserted by its own tests. */}
        <div className="px-5 py-6 sm:px-7 sm:py-8">
          {message.body?.trim() ? (
            <div
              className="message-body max-w-[68ch] text-sm leading-relaxed text-foreground"
              dangerouslySetInnerHTML={{ __html: renderEmailHtml(message.body) }}
            />
          ) : (
            <p className="text-sm text-muted-foreground italic">
              {message.status === 'skipped'
                ? 'Nothing was sent, so no text was recorded — the reason is below.'
                : 'The text of this one was not kept — only the fact that it was sent. SMS rows store a redacted preview, and anything that looked like a passcode was removed before it was written.'}
            </p>
          )}

          {message.attachments.length > 0 && (
            <div className="mt-6 flex flex-wrap gap-2 border-t border-border/60 pt-4">
              {message.attachments.map((file) => (
                <span
                  key={file.path}
                  className="flex items-center gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs"
                >
                  <Paperclip className="size-3.5 text-muted-foreground" aria-hidden />
                  <span className="truncate">{file.name}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {Math.max(1, Math.round(file.size / 1024))} KB
                  </span>
                </span>
              ))}
            </div>
          )}

          {message.engagement && (
            <div className="mt-6 max-w-[68ch]">
              <NoticeReactions
                id={message.id}
                likes={message.engagement.likes}
                liked={message.engagement.liked}
                views={message.engagement.views}
              />
            </div>
          )}
        </div>

        {(failure || facts.length > 0) && (
          <footer className="space-y-3 border-t border-border/70 bg-muted/20 px-5 py-4 sm:px-7">
            {failure && (
              /*
                What went wrong, sorted — and the provider's own words kept
                underneath it. A bounce and a network timeout are the same
                colour of red and demand opposite responses: one is a wrong
                address that stays broken until somebody fixes the record, the
                other fixed itself ninety seconds later. The classification is
                a guess from substrings, right often enough to be worth making
                and wrong often enough that hiding the evidence behind it would
                be indefensible.
              */
              <div
                className={cn(
                  'space-y-1.5 rounded-xl border p-3',
                  failure.tone === 'destructive'
                    ? 'border-destructive/40 bg-destructive-subtle/40'
                    : failure.tone === 'warning'
                      ? 'border-warning/40 bg-warning-subtle/40'
                      : 'border-border/70 bg-muted/30',
                )}
              >
                <p
                  className={cn(
                    'flex items-center gap-2 text-xs font-bold',
                    failure.tone === 'destructive'
                      ? 'text-destructive'
                      : failure.tone === 'warning'
                        ? 'text-warning-strong'
                        : 'text-muted-foreground',
                  )}
                >
                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                  {failure.label}
                </p>
                {failure.hint && (
                  <p className="text-xs text-muted-foreground">{failure.hint}</p>
                )}
                {message.error && (
                  <p className="rounded-none border border-border/60 bg-card px-2.5 py-1.5 font-mono text-[11px] break-words text-muted-foreground">
                    {describeReason(message.error)}
                  </p>
                )}
              </div>
            )}
            {facts.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {facts.map((fact) => (
                  <Fact key={fact.label} label={fact.label}>
                    {fact.value}
                  </Fact>
                ))}
              </div>
            )}
          </footer>
        )}
      </article>

      {/* ── Who it reached ──────────────────────────────────────────────── */}
      {message.source === 'campaign' && (
        <section className="overflow-hidden rounded-none border border-border bg-card shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-5 py-3.5 sm:px-7">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Users className="size-4 text-muted-foreground" aria-hidden />
              Who it reached
            </h2>
            <p className="text-xs text-muted-foreground tabular-nums">
              <span className="font-semibold text-foreground">{message.delivered ?? 0}</span>{' '}
              accepted
              {message.failed ? ` · ${message.failed} failed` : ''}
            </p>
          </div>
          <div className="px-5 py-4 sm:px-7">
            <DeliveryHistoryView communicationId={message.id} />
          </div>
        </section>
      )}

      {message.source === 'log' && (
        <section className="rounded-none border border-border bg-card px-5 py-4 shadow-xs sm:px-7">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="size-4 text-muted-foreground" aria-hidden />
            One message, one address
          </h2>
          <p className="mt-1.5 text-xs text-muted-foreground">
            This is a single attempt from the delivery log — the school&apos;s record that it
            went out, kept whether it succeeded or not. It is not editable and cannot be
            removed: it is what settles &ldquo;was my child told&rdquo;.
          </p>
          <p className="mt-3 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-2.5 font-mono text-xs">
            {message.recipient}
          </p>
        </section>
      )}

      {message.source === 'notification' && message.readAt && (
        <p className="flex items-center gap-2 rounded-2xl border border-success/30 bg-success-subtle/40 px-5 py-3 text-xs text-success-strong sm:px-7">
          <MailOpen className="size-3.5 shrink-0" aria-hidden />
          You read this on {formatDateTime(message.readAt)}.
        </p>
      )}

      {message.source === 'notification' && (
        <section
          className={cn(
            'rounded-none border border-border bg-card px-5 py-4 text-xs shadow-xs sm:px-7',
            'text-muted-foreground',
          )}
        >
          Addressed to you alone. It sits in your own notification centre, not in
          anything the school sent out. So removing it affects nobody
          else&apos;s copy. The delivery log keeps the school&apos;s own
          record of what was sent either way.
        </section>
      )}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Remove this from your inbox?"
        description="It is removed from your notification centre only. The delivery log keeps the school's own record of what was sent, and your colleagues keep their copy."
        confirmLabel="Remove"
        destructive
        onConfirm={remove}
      />
    </div>
  );
}
