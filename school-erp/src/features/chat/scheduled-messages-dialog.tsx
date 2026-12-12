'use client';

import { AlertTriangle, CalendarClock, Loader2, Trash2 } from '@/components/icon-set';
import { useEffect, useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { ScheduledMessage } from '@/features/chat/queries';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { formatDateTime, formatRelative } from '@/lib/format';

/**
 * Everything this person has queued, and the only place it can be called off.
 *
 * Failed ones are on the same list on purpose. A scheduled message that could
 * not be sent — the sender left the group, the group went admins-only — is the
 * one case where silence is unacceptable: the person believes they have written
 * to somebody and has no other way to find out that they have not.
 */
export function ScheduledMessagesDialog({
  open,
  onOpenChange,
  initial,
  listMyScheduledMessages,
  cancelScheduledMessage,
  dismissScheduledMessage,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: ScheduledMessage[];
  listMyScheduledMessages: () => Promise<ActionResult<ScheduledMessage[]>>;
  cancelScheduledMessage: (id: string) => Promise<ActionResult<ScheduledMessage[]>>;
  dismissScheduledMessage: (id: string) => Promise<ActionResult<ScheduledMessage[]>>;
  onChange: (all: ScheduledMessage[]) => void;
}) {
  const [rows, setRows] = useState(initial);
  const [pending, startTransition] = useTransition();

  // Refetched every time it is opened: the sweeper runs on a clock, so what
  // was pending when the page loaded may well have been sent since.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void listMyScheduledMessages().then((result) => {
      if (cancelled || !result.ok) return;
      setRows(result.data);
      onChange(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, [open, listMyScheduledMessages, onChange]);

  function act(run: () => Promise<ActionResult<ScheduledMessage[]>>) {
    startTransition(async () => {
      const result = await run();
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setRows(result.data);
      onChange(result.data);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader icon={CalendarClock}>
          <DialogTitle>
            Scheduled messages
          </DialogTitle>
          <DialogDescription>
            Written, not sent. No one in the conversation can see these yet.
          </DialogDescription>
        </DialogHeader>

        {rows.length === 0 ? (
          <div className="py-10 text-center">
            <CalendarClock className="mx-auto mb-2 size-6 text-muted-foreground" aria-hidden />
            <p className="text-xs font-bold">Nothing queued</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Use the clock in the composer to write something now and send it later.
            </p>
          </div>
        ) : (
          <ul className="max-h-96 space-y-2 overflow-y-auto">
            {rows.map((row) => (
              <li
                key={row.id}
                className={
                  row.status === 'failed'
                    ? 'rounded-xl border border-rose-300 bg-rose-50 p-3 dark:border-rose-800 dark:bg-rose-950/40'
                    : 'rounded-none border border-border/80 bg-card p-3'
                }
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <p className="truncate text-xs font-extrabold">{row.conversationName}</p>
                      <span
                        className="ml-auto shrink-0 text-[10px] tabular-nums text-muted-foreground"
                        title={formatDateTime(row.sendAt)}
                      >
                        {row.status === 'failed' ? 'did not send' : formatRelative(row.sendAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{row.body}</p>
                    {row.status === 'failed' ? (
                      <p className="mt-1 flex items-start gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                        <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden />
                        {row.failureReason ?? 'It could not be sent.'}
                      </p>
                    ) : (
                      <p className="mt-1 text-[10px] font-semibold text-muted-foreground">
                        Sends {formatDateTime(row.sendAt)}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      act(() =>
                        row.status === 'failed'
                          ? dismissScheduledMessage(row.id)
                          : cancelScheduledMessage(row.id),
                      )
                    }
                    className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive"
                    aria-label={row.status === 'failed' ? 'Dismiss' : `Cancel the message to ${row.conversationName}`}
                  >
                    {pending ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Trash2 className="size-3.5" aria-hidden />
                    )}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
