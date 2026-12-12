import { Mail, MessageSquare, PenLine, TriangleAlert } from '@/components/icon-set';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { composeHandoffQuery } from '@/features/communication/handoff';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { MessageLogRow } from '@/types/database';

/**
 * What this family has been sent, and the way to send them something.
 *
 * The reason `message_log` exists at all: a school that has approved an
 * admission will be asked, sooner or later, whether the parent was told — and
 * "we sent it" is not a claim an application should make from memory. This is
 * the screen that answers it, and it answers honestly.
 *
 * No directive of its own: its only parent is the workspace, which is
 * `'use client'`, so this ships as part of that tree. The list itself is
 * still inert — every row is something that already happened — and the one
 * button on it writes nothing here. It carries this applicant to the message
 * composer, which is the screen that can schedule a message, attach a
 * circular to it, or route it down the SMS→WhatsApp cascade. Reading what a
 * family was told is exactly where somebody decides to tell them something
 * else, so that is where the door belongs.
 */

const CHANNEL_LABEL: Record<MessageLogRow['channel'], string> = {
  sms: 'SMS',
  email: 'Email',
  // Joined the log with 0115, when campaigns started recording who they
  // reached. An enquiry has never been pushed to, but the map has to be total.
  push: 'Push',
  // And WhatsApp with 0144. An enquiry could genuinely be messaged this way
  // once a school configures it, so this one is not merely for totality.
  whatsapp: 'WhatsApp',
};

/**
 * Three statuses, three colours, and the middle one is the point.
 *
 * `sent` is green but says "accepted by the provider" rather than "delivered",
 * because a gateway accepting a message is not a carrier handing it to a
 * phone, and a green tick that overstates itself is how an office ends up
 * telling a parent something untrue.
 *
 * `skipped` is grey, not red. Nothing broke — the school has not set a gateway
 * up, or there was no number on file — and those are fixed in a different
 * place from a failure.
 */
const STATUS: Record<
  MessageLogRow['status'],
  { label: string; note: string; className: string }
> = {
  sent: {
    label: 'Sent',
    note: 'Accepted by the provider. Delivery to the handset is not confirmed here.',
    className: 'border-success/40 bg-success-subtle/40 text-success-strong',
  },
  failed: {
    label: 'Failed',
    note: 'The provider refused it.',
    className: 'border-destructive/40 bg-destructive-subtle text-destructive',
  },
  skipped: {
    label: 'Not sent',
    note: 'Sending was not set up, or there was no address saved.',
    className: 'border-border bg-surface text-muted-foreground',
  },
};

/** What the message was for, in the reader's words rather than the code's. */
const PURPOSE_LABEL: Record<string, string> = {
  'admission.login': 'Portal login',
};

export function MessagesTab({
  messages,
  enquiryId,
  canCompose,
}: {
  messages: MessageLogRow[];
  /** Which record a new message would be addressed about. */
  enquiryId: string;
  /**
   * Whether this user may write in the communication module.
   *
   * Another module's desk, so it is asked of `communication` rather than
   * assumed from whoever may edit this record — and the composer's own page
   * turns a read-only visitor away, so a button offered here without the
   * grant would simply bounce.
   */
  canCompose: boolean;
}) {
  /**
   * The composer, with this one applicant already addressed.
   *
   * Only the id travels. The composer's own page reads the name back under the
   * sender's session and `audience.ts` resolves the applicant to the PARENT,
   * who is who an admission message is for — none of which this tab has to
   * know or repeat. See `communication/handoff.ts`.
   */
  const composeButton = canCompose ? (
    <Button asChild variant="outline" size="sm">
      <Link href={`/communication/compose?${composeHandoffQuery('applicants', [enquiryId])}`}>
        <PenLine className="size-4" aria-hidden /> Compose a message
      </Link>
    </Button>
  ) : undefined;

  if (messages.length === 0) {
    return (
      <EmptyState
        icon={MessageSquare}
        title="Nothing sent yet"
        description="Messages this system sends to the family are recorded here, along with the result of each one. These include portal login details, and later a receipt or a reminder."
        action={composeButton}
      />
    );
  }

  return (
    <div className="space-y-3">
      {composeButton && <div className="flex justify-end">{composeButton}</div>}
      <ul className="space-y-2">
        {messages.map((message) => {
          const status = STATUS[message.status];

          return (
            <li
              key={message.id}
              className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4 text-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface">
                    {message.channel === 'sms' ? (
                      <MessageSquare className="size-4 text-muted-foreground" aria-hidden />
                    ) : (
                      <Mail className="size-4 text-muted-foreground" aria-hidden />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium">
                      {PURPOSE_LABEL[message.purpose] ?? message.purpose}
                      <span className="text-muted-foreground">
                        {' · '}
                        {CHANNEL_LABEL[message.channel]}
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      To {message.recipient} · {formatDateTime(message.created_at)}
                      {message.provider ? ` · via ${message.provider}` : ''}
                    </p>
                  </div>
                </div>

                <span
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs font-medium',
                    status.className,
                  )}
                  title={status.note}
                >
                  {status.label}
                </span>
              </div>

              {/* The redacted first line — never the passcode. */}
              {message.preview && (
                <p className="mt-3 border-l-2 border-border pl-3 text-xs text-muted-foreground">
                  {message.preview}
                </p>
              )}

              {/* The provider's own words. Kept verbatim: "401: invalid api-key"
                  tells whoever set the gateway up exactly what to fix, and a
                  friendlier paraphrase would not. */}
              {message.error && (
                <p className="mt-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive-subtle px-3 py-2 text-xs">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
                  <span className="font-mono break-all">{message.error}</span>
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <p className="text-xs text-muted-foreground">
        Message text is not kept. A passcode goes out by SMS, and a log row is a place a
        secret would live forever — the line above each entry is a redacted preview.
      </p>
    </div>
  );
}
