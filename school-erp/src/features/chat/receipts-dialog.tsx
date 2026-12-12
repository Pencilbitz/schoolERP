'use client';

import { Check, CheckCheck, Loader2 } from '@/components/icon-set';
import { useEffect, useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { MessageReceipt } from '@/features/chat/queries';
import type { ActionResult } from '@/lib/actions/types';
import { formatDateTime, formatRelative } from '@/lib/format';

/**
 * Who has read one message.
 *
 * The question `messages.read_at` could never answer: it is a single column on
 * the message, stamped by whichever recipient opened the thread first, so the
 * sender's double tick in a group of thirty has always meant "somebody". The
 * per-member fact is each participant's `conversation_state.last_read_at`, and
 * this is the first thing to read it back.
 *
 * "Read" therefore means "opened the conversation after this was sent", and the
 * dialog says so rather than implying an eye on this specific line — that is
 * the strongest claim the data actually supports.
 */
export function ReceiptsDialog({
  messageId,
  open,
  onOpenChange,
  getMessageReceipts,
}: {
  messageId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  getMessageReceipts: (messageId: string) => Promise<ActionResult<MessageReceipt[]>>;
}) {
  /**
   * The answer, and WHICH message it is the answer to.
   *
   * Kept as one value so "still loading" can be derived rather than set: a
   * result for the previous message is not a result for this one, and clearing
   * it from inside the effect would be a render caused by a render.
   */
  const [loaded, setLoaded] = useState<{ messageId: string; rows: MessageReceipt[] } | null>(null);

  useEffect(() => {
    if (!open || !messageId) return;
    let cancelled = false;
    void getMessageReceipts(messageId).then((result) => {
      if (cancelled) return;
      setLoaded({ messageId, rows: result.ok ? result.data : [] });
    });
    return () => {
      cancelled = true;
    };
  }, [open, messageId, getMessageReceipts]);

  const rows = loaded && loaded.messageId === messageId ? loaded.rows : null;
  const recipients = (rows ?? []).filter((row) => !row.isSender);
  const read = recipients.filter((row) => row.readAt !== null);
  const waiting = recipients.filter((row) => row.readAt === null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Who has read this</DialogTitle>
          <DialogDescription>
            &ldquo;Read&rdquo; means they opened the conversation after this was sent.
            That is as much as the app can honestly tell.
          </DialogDescription>
        </DialogHeader>

        {rows === null ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
          </div>
        ) : recipients.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted-foreground">
            No one else is in this conversation.
          </p>
        ) : (
          <div className="max-h-96 space-y-4 overflow-y-auto">
            <section>
              <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold tracking-wide text-emerald-700 uppercase dark:text-emerald-400">
                <CheckCheck className="size-3" aria-hidden />
                Read · {read.length}
              </p>
              {read.length === 0 ? (
                <p className="px-1 text-[11px] text-muted-foreground">Nobody yet.</p>
              ) : (
                <ul className="space-y-1">
                  {read.map((row) => (
                    <li key={row.profileId} className="flex items-center gap-2 rounded-lg px-1 py-1">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-[10px] font-extrabold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                        {row.fullName.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold">{row.fullName}</span>
                      <span
                        className="shrink-0 text-[10px] tabular-nums text-muted-foreground"
                        title={row.readAt ? formatDateTime(row.readAt) : undefined}
                      >
                        {row.readAt ? formatRelative(row.readAt) : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-bold tracking-wide text-muted-foreground uppercase">
                <Check className="size-3" aria-hidden />
                Not yet · {waiting.length}
              </p>
              {waiting.length === 0 ? (
                <p className="px-1 text-[11px] text-muted-foreground">Everyone has read it.</p>
              ) : (
                <ul className="space-y-1">
                  {waiting.map((row) => (
                    <li key={row.profileId} className="flex items-center gap-2 rounded-lg px-1 py-1">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-extrabold text-muted-foreground">
                        {row.fullName.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{row.fullName}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
