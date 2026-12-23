'use client';

import {
  ArrowUpRight,
  MailOpen,
  Send,
  Trash2,
  User,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { markRead } from '@/features/notifications/actions';
import { DeliveryHistoryView } from './delivery-history';
import { channelMeta } from './channel-style';
import { classifyFailure } from './failure';
import { describeReason } from './purpose';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';

/**
 * One message, opened.
 *
 * ── Why the list needed this at all ───────────────────────────────────────
 * Every row in the mailbox is a truncated line: a subject clipped at the
 * column, a body reduced to `line-clamp-1`, a recipient folded into the
 * preview. That is right for a list and useless for the moment somebody
 * actually cares — a parent on the phone saying they were never told, an
 * office wondering what the wording was, a clerk who needs the gateway's
 * reference to raise a ticket. All of it existed and none of it could be read.
 *
 * ── Why one window for three kinds of row ─────────────────────────────────
 * A campaign, an automatic alert and a notification in one's own bell are
 * three tables, and the questions asked of them are the same three: what did
 * it say, who was it sent to, and what happened to it. The differences are
 * confined to the "who" panel, which is the only part that genuinely differs —
 * a campaign has hundreds of recipients and gets the delivery history, a log
 * row has exactly one address, a bell entry has you.
 */

export interface DetailRow {
  id: string;
  subject: string;
  body: string | null;
  detail: string | null;
  channels: string[];
  status: string;
  statusLabel: string;
  statusVariant: 'success' | 'info' | 'secondary' | 'warning' | 'destructive';
  sender: string;
  at: string | null;
  scheduledFor: string | null;
  tag: string | null;
  delivered: number | null;
  failed: number | null;
  reason: string | null;
  recipient: string | null;
  provider: string | null;
  providerRef: string | null;
  purpose: string | null;
  source: 'campaign' | 'log' | 'notification';
  unread?: boolean;
  href?: string | null;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold tracking-wide uppercase text-muted-foreground">
        {label}
      </p>
      <p className="mt-0.5 truncate text-xs text-foreground">{children}</p>
    </div>
  );
}

export function MessageDetailDialog({
  row,
  canEdit,
  onClose,
  onEdit,
  onSend,
  onDelete,
}: {
  row: DetailRow | null;
  canEdit: boolean;
  onClose: () => void;
  /** Campaign only, and only while it is still a draft. */
  onEdit?: () => void;
  onSend?: () => void;
  onDelete?: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  if (!row) return null;

  const isDraft = row.source === 'campaign' && row.status === 'draft';

  /*
   * There is no dismiss here any more.
   *
   * The Inbox used to offer "remove from your inbox" on a notification, and it
   * read as a delete beside every other row's delete. It is the record of what
   * reached this person — the thing "was I told about the fee change" is
   * settled against — and a record one party can clear is not a record. Only a
   * campaign can be deleted now, and only by whoever wrote it.
   */

  function read() {
    startTransition(async () => {
      await markRead([row!.id]);
      router.refresh();
    });
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="pe-6">{row.subject}</DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-1.5">
              <Badge variant={row.statusVariant}>{row.statusLabel}</Badge>
              {row.channels.map((channel) => {
                const meta = channelMeta(channel);
                return (
                  <Badge key={channel} variant="secondary">
                    {meta?.label ?? channel}
                  </Badge>
                );
              })}
              {row.tag && <Badge variant="outline">{row.tag}</Badge>}
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[62dvh] space-y-4 overflow-y-auto pe-1">
            {/* ── What it said ─────────────────────────────────────────── */}
            <section>
              <p className="text-[11px] font-semibold tracking-wide uppercase text-muted-foreground">
                The message
              </p>
              <div className="mt-1.5 rounded-xl border border-border/70 bg-muted/30 p-3.5 text-sm whitespace-pre-wrap">
                {/*
                  The preview, when there is no stored body. An SMS row keeps a
                  redacted preview rather than the full text — `lib/messaging`
                  strips anything that looked like a passcode before writing it
                  — so this is as much as exists, and saying so beats an empty
                  panel that reads as a bug.
                */}
                {row.body?.trim() || row.detail?.trim() || (
                  <span className="text-muted-foreground">
                    The text of this one was not kept. Only the fact that it was sent is recorded.
                  </span>
                )}
              </div>
            </section>

            {/* ── Who, when, and by what route ─────────────────────────── */}
            <section className="grid grid-cols-2 gap-3 rounded-xl border border-border/70 p-3.5 sm:grid-cols-3">
              <Fact label="Sent by">{row.sender}</Fact>
              <Fact label="When">{row.at ? formatDateTime(row.at) : '—'}</Fact>
              {row.scheduledFor && (
                <Fact label="Scheduled for">{formatDateTime(row.scheduledFor)}</Fact>
              )}
              {row.recipient && <Fact label="Sent to">{row.recipient}</Fact>}
              {row.provider && <Fact label="Carried by">{row.provider}</Fact>}
              {row.providerRef && (
                // The one field on this window that is not for the school at
                // all: it is what a gateway's support desk asks for first.
                <Fact label="Gateway reference">
                  <span className="font-mono text-[11px]">{row.providerRef}</span>
                </Fact>
              )}
              {row.purpose && <Fact label="Raised by">{row.purpose}</Fact>}
              {row.delivered !== null && (
                <Fact label="Reached">
                  {row.delivered} reached
                  {row.failed ? ` · ${row.failed} not reached` : ''}
                </Fact>
              )}
            </section>

            {/* ── Why it did not arrive, sorted ──────────────────────────
                This was the provider's verbatim sentence in a yellow box and
                nothing else: "550 5.1.1 recipient address rejected: user
                unknown" and "connect ETIMEDOUT 13.234.5.6:587" are the same
                colour of warning here and demand opposite responses — the
                first is a wrong address on a family's record, the second a
                network that has already fixed itself. The mailbox row and the
                reading page have classified it since `failure.ts` existed;
                this window, which is the one opened to find out WHY, did not.

                The verbatim text stays, underneath, for the reason
                `failure.ts` gives: the classification is a guess made from
                substrings, and hiding the evidence behind it would be
                indefensible. `describeReason` tidies the known codes
                (`no_phone` → "No phone number on file") without replacing an
                unrecognised one. */}
            {(() => {
              const failure = classifyFailure(row.status, row.reason);
              if (!failure && !row.reason) return null;
              return (
                <div
                  className={`space-y-1.5 rounded-xl border p-3 text-xs ${
                    failure?.tone === 'destructive'
                      ? 'border-destructive/40 bg-destructive-subtle/40'
                      : 'border-warning/40 bg-warning-subtle/40'
                  }`}
                >
                  {failure && (
                    <p
                      className={`font-semibold ${
                        failure.tone === 'destructive'
                          ? 'text-destructive'
                          : failure.tone === 'warning'
                            ? 'text-warning-strong'
                            : 'text-muted-foreground'
                      }`}
                    >
                      {failure.label}
                    </p>
                  )}
                  {failure?.hint && <p className="text-muted-foreground">{failure.hint}</p>}
                  {row.reason && (
                    <p className="rounded-xl border border-border/60 bg-card px-2.5 py-1.5 font-mono text-[11px] break-words text-muted-foreground">
                      {describeReason(row.reason)}
                    </p>
                  )}
                </div>
              );
            })()}

            {/* ── Who it actually reached ──────────────────────────────── */}
            {row.source === 'campaign' && (
              <section>
                <p className="text-[11px] font-semibold tracking-wide uppercase text-muted-foreground">
                  Every recipient
                </p>
                {/*
                  The existing per-recipient view, embedded rather than hidden
                  behind a second button. "Who got it" is the question this
                  window is opened to answer, and making it one more click away
                  is how it went unread for a year.
                */}
                <div className="mt-1.5">
                  <DeliveryHistoryView communicationId={row.id} />
                </div>
              </section>
            )}

            {row.source === 'notification' && (
              <p className="flex items-center gap-2 rounded-xl border border-border/70 bg-muted/20 p-3 text-xs text-muted-foreground">
                <User className="size-3.5 shrink-0" aria-hidden />
                This one was addressed to you alone. It is in your notification centre, not
                something the school sent out.
              </p>
            )}
          </div>

          {/* ── What may be done about it ─────────────────────────────── */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              {row.href && (
                <Button size="sm" variant="outline" asChild>
                  <Link href={row.href}>
                    Open the record
                    <ArrowUpRight className="size-3.5" aria-hidden />
                  </Link>
                </Button>
              )}
              {row.source === 'notification' && row.unread && (
                <Button size="sm" variant="ghost" disabled={pending} onClick={read}>
                  <MailOpen className="size-3.5" aria-hidden />
                  Mark read
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canEdit && isDraft && onSend && (
                <Button size="sm" onClick={onSend}>
                  <Send className="size-3.5" aria-hidden />
                  Send now
                </Button>
              )}
              {canEdit && isDraft && onEdit && (
                <Button size="sm" variant="outline" onClick={onEdit}>
                  Edit draft
                </Button>
              )}
              {canEdit && row.source === 'campaign' && onDelete && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  onClick={onDelete}
                >
                  <Trash2 className="size-3.5" aria-hidden />
                  Delete
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

    </>
  );
}
