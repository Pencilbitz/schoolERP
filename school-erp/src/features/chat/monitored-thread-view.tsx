'use client';

import {
  Building2,
  Eye,
  GraduationCap,
  Loader2,
  Megaphone,
  MessageSquare,
  Paperclip,
  Send,
  ShieldAlert,
  Users,
} from '@/components/icon-set';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { splitMentions } from '@/features/chat/mentions';
import {
  isLocalMessage,
  newestCommittedAt,
  upsertMessage,
  upsertMessages,
} from '@/features/chat/message-merge';
import type { ChatMessage, MonitoredConversationSummary } from '@/features/chat/queries';
import { useCatchUp } from '@/features/chat/use-catch-up';
import { useMessagesChannel } from '@/features/chat/use-messages-channel';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { formatDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Local-calendar-day identity — never `toISOString()`, which shifts the day either side of midnight in IST. */
function dayKeyOf(value: Date): string {
  return `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
}

function dayLabel(iso: string, today: Date): string {
  const at = new Date(iso);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (dayKeyOf(at) === dayKeyOf(today)) return 'Today';
  if (dayKeyOf(at) === dayKeyOf(yesterday)) return 'Yesterday';
  return formatDate(iso, 'd MMM yyyy');
}

const KIND_TILE: Record<MonitoredConversationSummary['kind'], string> = {
  class: 'bg-blue-100 text-blue-600 dark:bg-blue-950/60',
  department: 'bg-purple-100 text-purple-600 dark:bg-purple-950/60',
  custom: 'bg-orange-100 text-orange-600 dark:bg-orange-950/60',
  broadcast: 'bg-teal-100 text-teal-600 dark:bg-teal-950/60',
  direct: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60',
};

function KindIcon({ kind }: { kind: MonitoredConversationSummary['kind'] }) {
  if (kind === 'class') return <GraduationCap className="size-5" aria-hidden />;
  if (kind === 'department') return <Building2 className="size-5" aria-hidden />;
  if (kind === 'broadcast') return <Megaphone className="size-5" aria-hidden />;
  if (kind === 'direct') return <MessageSquare className="size-5" aria-hidden />;
  return <Users className="size-5" aria-hidden />;
}

export interface MonitoredThreadActions {
  loadNewerMonitoredMessages: (
    conversationId: string,
    since: string,
  ) => Promise<ActionResult<{ messages: ChatMessage[]; hasMore: boolean }>>;
  monitorIntervene: (input: unknown) => Promise<ActionResult<ChatMessage>>;
}

/**
 * A monitor's view of one conversation.
 *
 * Deliberately NOT `ChatThread`. Nobody's message is "mine" here, there are no
 * reactions to give, nothing to star or pin and no read receipt to send — the
 * reader is not a participant, and RLS would refuse most of it anyway. Every
 * message is rendered the same way, which is the visible difference between
 * reading your own conversation and supervising someone else's.
 *
 * Two things it does share with the real thread, because supervision that is
 * minutes out of date is not supervision:
 *
 *   * it is LIVE — the same `postgres_changes` channel, which 0383's widened
 *     read policy now delivers to a monitor as well,
 *   * and it catches up on reconnect, since a socket that drops resumes at the
 *     present and never replays what it missed.
 *
 * The composer only exists when the caller holds the separate `can_intervene`
 * grant, and what it writes is stamped as a monitor's note so that the people
 * in the conversation see an outsider speaking rather than an unexplained name
 * among themselves.
 */
export function MonitoredThreadView({
  conversation,
  initialMessages,
  memberNames,
  actions,
}: {
  conversation: MonitoredConversationSummary;
  initialMessages: ChatMessage[];
  memberNames: Record<string, string>;
  actions: MonitoredThreadActions;
}) {
  const [messages, setMessages] = useState(initialMessages);
  const [draft, setDraft] = useState('');
  const [sending, startSending] = useTransition();
  const today = new Date();

  const viewportRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef(initialMessages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const catchUp = useCatchUp(() => {
    const since = newestCommittedAt(messagesRef.current);
    if (!since) return;
    void actions.loadNewerMonitoredMessages(conversation.conversationId, since).then((result) => {
      if (!result.ok || result.data.messages.length === 0) return;
      setMessages((previous) => upsertMessages(previous, result.data.messages));
    });
  });

  useMessagesChannel(conversation.conversationId, {
    onInsert: (message) =>
      setMessages((previous) =>
        upsertMessage(previous, {
          ...message,
          attachments: [],
          replyPreview: null,
          isStarredByMe: false,
          reactions: [],
        }),
      ),
    onUpdate: (message) =>
      setMessages((previous) => previous.map((m) => (m.id === message.id ? { ...m, ...message } : m))),
    onReconnect: () => catchUp(),
  });

  // Follow the newest message. A supervision screen is watched, not read back
  // through, so there is no "you are reading history" case to protect here the
  // way the real thread has to.
  useEffect(() => {
    const el = viewportRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  function senderName(profileId: string, isMonitorNote: boolean): string {
    return memberNames[profileId] ?? (isMonitorNote ? 'A monitor' : 'Unknown');
  }

  function intervene() {
    const body = draft.trim();
    if (!body || sending) return;

    const clientToken = crypto.randomUUID();
    setDraft('');

    startSending(async () => {
      const result = await actions.monitorIntervene({
        conversationId: conversation.conversationId,
        body,
        clientToken,
      });
      if (!result.ok) {
        notifyActionFailure(result);
        setDraft(body);
        return;
      }
      setMessages((previous) => upsertMessage(previous, result.data));
      toast.success('Sent into the conversation, marked as a monitor’s message.');
    });
  }

  return (
    <div className="flex h-[calc(100dvh-13rem)] min-h-[26rem] flex-col overflow-hidden rounded-none border border-border/80 bg-card shadow-xs">
      <div className="flex shrink-0 items-center gap-3 border-b border-border/80 px-5 py-3.5">
        <div
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-xl',
            KIND_TILE[conversation.kind],
          )}
        >
          <KindIcon kind={conversation.kind} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-extrabold">{conversation.name}</p>
          <p className="truncate text-[11px] font-semibold text-muted-foreground">
            {messages.length} {messages.length === 1 ? 'message' : 'messages'}
            {conversation.kind !== 'direct' && ` · ${conversation.memberCount} members`}
          </p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-cyan-300 bg-cyan-50 px-2.5 py-1 text-[10px] font-bold text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300">
          <Eye className="size-3" aria-hidden />
          Live
        </span>
      </div>

      <div className="flex items-start gap-2.5 border-b border-border/80 bg-muted/40 px-5 py-2.5">
        <Eye className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <p className="text-[11px] text-muted-foreground">
          You&apos;re reading this as a monitor, not a member. Every time you open it is recorded in the chat activity
          log
          {conversation.canIntervene
            ? ', and anything you send here is marked as coming from a monitor.'
            : ", and you can't write in it."}
        </p>
      </div>

      <div ref={viewportRef} className="flex-1 overflow-y-auto px-5 py-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center">
            <div className="mb-1 flex size-14 items-center justify-center rounded-2xl border border-cyan-200 bg-cyan-100 text-cyan-600 dark:border-cyan-800 dark:bg-cyan-950/60">
              <Eye className="size-6" aria-hidden />
            </div>
            <p className="text-sm font-extrabold">Nothing has been said yet</p>
            <p className="max-w-72 text-xs text-muted-foreground">
              Anything posted here will appear for you as it is sent.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {messages.map((message, index) => {
              const previous = index > 0 ? messages[index - 1] : null;
              const startsNewDay =
                previous === null ||
                dayKeyOf(new Date(previous.created_at)) !== dayKeyOf(new Date(message.created_at));
              // A monitor's page never receives attachment rows for a deleted
              // message, so an empty body with no files IS the tombstone.
              const deleted = Boolean(message.deleted_at) || (!message.body && message.attachments.length === 0);
              const isNote = message.is_monitor_note;
              const pending = isLocalMessage(message);
              return (
                <li key={message.id}>
                  {startsNewDay && (
                    <div className="flex items-center gap-3 py-3" aria-hidden>
                      <span className="h-px flex-1 bg-border/70" />
                      <span className="rounded-full border border-border/80 bg-card px-3 py-1 text-[10px] font-bold tracking-wide text-muted-foreground uppercase shadow-xs">
                        {dayLabel(message.created_at, today)}
                      </span>
                      <span className="h-px flex-1 bg-border/70" />
                    </div>
                  )}
                  <div
                    className={cn(
                      'flex items-start gap-3 rounded-xl border px-3.5 py-2.5',
                      isNote
                        ? 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40'
                        : 'border-border/70 bg-muted/40',
                      pending && 'opacity-70',
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-9 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold',
                        isNote ? 'bg-amber-200 text-amber-900 dark:bg-amber-900 dark:text-amber-100' : 'bg-card',
                      )}
                    >
                      {isNote ? (
                        <ShieldAlert className="size-4" aria-hidden />
                      ) : (
                        senderName(message.sender_id, isNote).slice(0, 1).toUpperCase()
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="truncate text-xs font-bold">
                          {senderName(message.sender_id, isNote)}
                          {isNote && ' · monitor'}
                        </span>
                        <span
                          className="shrink-0 text-[10px] tabular-nums text-muted-foreground"
                          title={formatDateTime(message.created_at)}
                        >
                          {pending ? 'Sending…' : formatDate(message.created_at, 'h:mm a')}
                        </span>
                        {message.edited_at && !deleted && (
                          <span className="text-[10px] text-muted-foreground">(edited)</span>
                        )}
                      </div>
                      {deleted ? (
                        <p className="text-xs text-muted-foreground italic">This message was deleted</p>
                      ) : (
                        <>
                          {message.body && (
                            <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap">
                              {splitMentions(message.body).map((part, partIndex) =>
                                typeof part === 'string' ? (
                                  <span key={partIndex}>{part}</span>
                                ) : (
                                  <span
                                    key={partIndex}
                                    className="rounded bg-primary/15 px-0.5 font-medium text-primary-strong"
                                  >
                                    @{part.name}
                                  </span>
                                ),
                              )}
                            </p>
                          )}
                          {message.attachments.map((attachment) => (
                            <a
                              key={attachment.id}
                              href={attachment.url ?? undefined}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 flex items-center gap-1.5 text-xs text-primary-strong underline underline-offset-2"
                            >
                              <Paperclip className="size-3" aria-hidden />
                              {attachment.fileName}
                            </a>
                          ))}
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {conversation.canIntervene && (
        <form
          className="shrink-0 border-t border-border/80 bg-amber-50/60 px-4 py-3 dark:bg-amber-950/20"
          onSubmit={(event) => {
            event.preventDefault();
            intervene();
          }}
        >
          <p className="mb-2 flex items-center gap-1.5 text-[10px] font-bold tracking-wide text-amber-700 uppercase dark:text-amber-300">
            <ShieldAlert className="size-3" aria-hidden />
            Step in. Everyone in this conversation will see that this came from a monitor
          </p>
          <div className="flex items-end gap-2">
            <Textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  intervene();
                }
              }}
              rows={1}
              placeholder="Write to everyone in this conversation…"
              className="max-h-32 min-h-9 flex-1 resize-none rounded-xl bg-card"
            />
            <Button type="submit" size="icon" className="shrink-0 rounded-xl" disabled={sending || !draft.trim()}>
              {sending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Send className="size-4" aria-hidden />
              )}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
