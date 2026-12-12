'use client';

import {
  Brain,
  History,
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from '@/components/icon-set';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  deleteAssistantThread,
  forgetAssistantMemory,
  listAssistantMemories,
  listAssistantThreads,
  openAssistantThread,
  rateAssistantAnswer,
} from '@/features/assistant/actions';
import { useDictation, useSpeech } from '@/features/assistant/use-voice';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import type { AssistantAudience, AssistantMemoryRow } from '@/types/database';

/**
 * The assistant, on every screen.
 *
 * ── Why a floating panel and not a page ────────────────────────────────────
 * The question is almost always about the screen it is asked from — "whose fee
 * is this", "why is this child not in the list" — and a destination you have to
 * navigate to is a destination you lose your place to reach. So it opens over
 * the page, keeps the page behind it, and tells the model which screen the
 * reader is on.
 *
 * ── Why it clears the dock ─────────────────────────────────────────────────
 * `--app-dock-inset` is published by the dashboard shell and is the dock's
 * height — zero in the other navigation modes and below `lg`. A fixed button
 * measures the viewport, not the content, so without reading that variable this
 * sits underneath the dock on exactly the arrangement that has one.
 */

interface Exchange {
  id: string;
  role: 'user' | 'assistant';
  body: string;
  /** Tool names, in order, for the one-line trace under an answer. */
  tools?: string[];
  error?: string | null;
  /** Set once the turn is persisted; thumbs need it. */
  messageId?: string | null;
  verdict?: 'up' | 'down' | null;
}

interface ThreadSummary {
  id: string;
  title: string;
  message_count: number;
  last_message_at: string | null;
}

type Drawer = 'none' | 'history' | 'memory';

let localId = 0;
function nextLocalId(): string {
  localId += 1;
  return `local-${localId}`;
}

export function AssistantLauncher({
  audience,
  firstName,
}: {
  audience: AssistantAudience;
  /** Who it greets. Not used for anything the model is told — that comes from the session. */
  firstName: string;
}) {
  const pathname = usePathname();

  const [open, setOpen] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState('');
  const [runningTool, setRunningTool] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState<string | null>(null);
  const [learned, setLearned] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<Drawer>('none');
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [memories, setMemories] = useState<AssistantMemoryRow[]>([]);
  const [pending, startTransition] = useTransition();

  const speech = useSpeech();
  const dictation = useDictation(setDraft);

  const bottom = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  /** The turn in flight, so a closed panel can abandon it. */
  const abort = useRef<AbortController | null>(null);

  /* ── Keeping the last line in view ──────────────────────────────────────
     `scrollIntoView` on a ref rather than setting `scrollTop`: the body is a
     ScrollArea with its own viewport element, and reaching into it to compute a
     height is how this breaks the next time that component changes. */
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [exchanges, thinking, runningTool]);

  /* ⌘J / Ctrl+J. The palette owns ⌘K; this is next to it on the keyboard and
     not taken anywhere else in the product. */
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        setOpen((was) => !was);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) {
      // Focused after paint rather than in the same tick, so the panel's own
      // mount animation does not scroll the page to find the field.
      const handle = window.setTimeout(() => input.current?.focus(), 60);
      return () => window.clearTimeout(handle);
    }
    return undefined;
  }, [open]);

  /* A closed panel must not leave a request running — nor keep talking. */
  useEffect(() => {
    if (!open) {
      abort.current?.abort();
      abort.current = null;
      speech.stop();
      dictation.stop();
    }
  }, [open, speech, dictation]);

  const ask = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed || busy) return;

      dictation.stop();
      setFault(null);
      setLearned(null);
      setDraft('');
      setBusy(true);
      setThinking('');

      const localAnswerId = nextLocalId();

      setExchanges((rows) => [
        ...rows,
        { id: nextLocalId(), role: 'user', body: trimmed },
        { id: localAnswerId, role: 'assistant', body: '', tools: [] },
      ]);

      const controller = new AbortController();
      abort.current = controller;

      try {
        const response = await fetch('/api/assistant/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            question: trimmed,
            threadId,
            audience,
            pagePath: pathname,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          const payload = (await response.json().catch(() => null)) as { error?: string } | null;
          setFault(payload?.error ?? 'The assistant could not answer just now.');
          setExchanges((rows) => rows.filter((row) => row.id !== localAnswerId));
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let spokenFrom = 0;
        let answer = '';

        /* NDJSON: one event per line, and the last line of a chunk may be half
           an event — so the tail stays in the buffer until its newline shows up. */
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            if (!line.trim()) continue;

            let event: Record<string, unknown>;
            try {
              event = JSON.parse(line) as Record<string, unknown>;
            } catch {
              continue;
            }

            switch (event.t) {
              case 'thread':
                setThreadId(String(event.id));
                break;

              case 'think':
                setThinking((was) => `${was}${String(event.v)}`.slice(-400));
                break;

              case 'text': {
                const piece = String(event.v);
                answer += piece;
                setExchanges((rows) =>
                  rows.map((row) =>
                    row.id === localAnswerId ? { ...row, body: row.body + piece } : row,
                  ),
                );

                /*
                  Spoken a sentence at a time rather than at the end.

                  `speechSynthesis` queues utterances, so handing it each
                  finished sentence as it arrives means the answer is being read
                  while the rest is still being written — and a reader who has
                  heard enough can stop it. Handing it the whole answer at the
                  end would mean silence for the length of the answer first.
                */
                if (speech.on) {
                  const edge = answer.lastIndexOf('. ');
                  if (edge > spokenFrom) {
                    speech.speak(answer.slice(spokenFrom, edge + 1));
                    spokenFrom = edge + 1;
                  }
                }
                break;
              }

              case 'tool': {
                const name = String(event.name);
                if (event.ok === undefined) {
                  setRunningTool(name);
                } else {
                  setRunningTool(null);
                  setExchanges((rows) =>
                    rows.map((row) =>
                      row.id === localAnswerId
                        ? { ...row, tools: [...(row.tools ?? []), name] }
                        : row,
                    ),
                  );
                }
                break;
              }

              case 'done':
                setExchanges((rows) =>
                  rows.map((row) =>
                    row.id === localAnswerId
                      ? { ...row, messageId: (event.messageId as string | null) ?? null }
                      : row,
                  ),
                );
                setThinking('');
                setRunningTool(null);
                if (speech.on && answer.length > spokenFrom) {
                  speech.speak(answer.slice(spokenFrom));
                }
                break;

              case 'learned': {
                const kept = (event.kept as string[] | undefined) ?? [];
                const dropped = (event.dropped as string[] | undefined) ?? [];
                const parts = [
                  kept.length > 0 ? `remembered ${kept.join(', ')}` : null,
                  dropped.length > 0 ? `forgot ${dropped.join(', ')}` : null,
                ].filter(Boolean);
                if (parts.length > 0) setLearned(parts.join(' · '));
                break;
              }

              case 'error':
                setFault(String(event.v));
                setExchanges((rows) =>
                  rows.map((row) =>
                    row.id === localAnswerId
                      ? { ...row, error: String(event.v) }
                      : row,
                  ),
                );
                break;

              default:
                break;
            }
          }
        }
      } catch (error) {
        // An abort is the reader closing the panel, not a failure.
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          setFault('The connection dropped before the answer finished.');
        }
      } finally {
        abort.current = null;
        setBusy(false);
        setThinking('');
        setRunningTool(null);
      }
    },
    [audience, busy, dictation, pathname, speech, threadId],
  );

  const rate = useCallback((messageId: string, verdict: 'up' | 'down') => {
    setExchanges((rows) =>
      rows.map((row) => (row.messageId === messageId ? { ...row, verdict } : row)),
    );
    startTransition(async () => {
      await rateAssistantAnswer({ messageId, verdict });
    });
  }, []);

  const showHistory = useCallback(() => {
    setDrawer('history');
    startTransition(async () => {
      const result = await listAssistantThreads(audience);
      if (result.ok) setThreads(result.data);
    });
  }, [audience]);

  const showMemory = useCallback(() => {
    setDrawer('memory');
    startTransition(async () => {
      const result = await listAssistantMemories();
      if (result.ok) setMemories(result.data);
    });
  }, []);

  const resume = useCallback((id: string) => {
    startTransition(async () => {
      const result = await openAssistantThread(id);
      if (!result.ok) {
        setFault(result.error);
        return;
      }
      setThreadId(id);
      setExchanges(
        result.data.messages.map((row) => ({
          id: row.id,
          role: row.role,
          body: row.body,
          tools: row.tool_calls.map((call) => call.name),
          error: row.error,
          messageId: row.id,
        })),
      );
      setDrawer('none');
    });
  }, []);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open the assistant"
        className={cn(
          'fixed right-4 z-40 flex items-center gap-2 rounded-full border border-border bg-card px-4 py-3',
          'shadow-lg transition hover:shadow-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          'bottom-[calc(var(--app-dock-inset,0px)+1rem)]',
        )}
      >
        <Sparkles className="size-4 text-primary-strong" aria-hidden />
        <span className="hidden text-sm font-medium sm:inline">Ask</span>
      </button>
    );
  }

  return (
    <div
      className={cn(
        'fixed right-0 z-40 flex w-full flex-col overflow-hidden border border-border bg-card shadow-2xl',
        'bottom-0 h-[85dvh] rounded-t-2xl',
        'sm:right-4 sm:w-[27rem] sm:rounded-2xl',
        'sm:bottom-[calc(var(--app-dock-inset,0px)+1rem)] sm:h-[min(38rem,80dvh)]',
      )}
      role="dialog"
      aria-label="Assistant"
    >
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-1 border-b border-border px-3 py-2">
        <Sparkles className="size-4 shrink-0 text-primary-strong" aria-hidden />
        <p className="flex-1 truncate text-sm font-semibold">Assistant</p>

        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="What you remember about me"
          onClick={() => (drawer === 'memory' ? setDrawer('none') : showMemory())}
        >
          <Brain className={cn('size-4', drawer === 'memory' && 'text-primary-strong')} aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Earlier conversations"
          onClick={() => (drawer === 'history' ? setDrawer('none') : showHistory())}
        >
          <History className={cn('size-4', drawer === 'history' && 'text-primary-strong')} aria-hidden />
        </Button>
        {speech.supported && (
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={speech.on ? 'Stop reading answers aloud' : 'Read answers aloud'}
            onClick={() => speech.setOn(!speech.on)}
          >
            {speech.on ? (
              <Volume2 className="size-4 text-primary-strong" aria-hidden />
            ) : (
              <VolumeX className="size-4" aria-hidden />
            )}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Close the assistant"
          onClick={() => setOpen(false)}
        >
          <X className="size-4" aria-hidden />
        </Button>
      </div>

      {/* ── Drawers ────────────────────────────────────────────────────── */}
      {drawer === 'history' && (
        <div className="max-h-56 overflow-y-auto border-b border-border bg-muted/30 p-2">
          {pending && threads.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">Loading…</p>
          ) : threads.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              No earlier conversations yet.
            </p>
          ) : (
            <ul className="space-y-1">
              {threads.map((thread) => (
                <li key={thread.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => resume(thread.id)}
                    className="flex-1 truncate rounded-md px-2 py-1.5 text-left text-xs hover:bg-background"
                  >
                    {thread.title}
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`Delete “${thread.title}”`}
                    onClick={() =>
                      startTransition(async () => {
                        await deleteAssistantThread(thread.id);
                        setThreads((rows) => rows.filter((row) => row.id !== thread.id));
                        if (threadId === thread.id) {
                          setThreadId(null);
                          setExchanges([]);
                        }
                      })
                    }
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {drawer === 'memory' && (
        <div className="max-h-56 overflow-y-auto border-b border-border bg-muted/30 p-2">
          <p className="px-2 pb-1 text-[0.7rem] text-muted-foreground">
            Only you can see these. The assistant adds to them as you talk to it.
          </p>
          {pending && memories.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">Loading…</p>
          ) : memories.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              Nothing remembered yet.
            </p>
          ) : (
            <ul className="space-y-1">
              {memories.map((memory) => (
                <li key={memory.id} className="flex items-start gap-1">
                  <div className="flex-1 rounded-md px-2 py-1.5 text-xs">
                    <span className="font-medium">{memory.subject}</span>
                    <span className="text-muted-foreground"> — {memory.detail}</span>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0"
                    aria-label={`Forget “${memory.subject}”`}
                    onClick={() =>
                      startTransition(async () => {
                        await forgetAssistantMemory(memory.id);
                        setMemories((rows) => rows.filter((row) => row.id !== memory.id));
                      })
                    }
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* ── Conversation ───────────────────────────────────────────────── */}
      <ScrollArea className="flex-1">
        <div className="space-y-3 p-3">
          {exchanges.length === 0 && (
            <div className="rounded-xl border border-dashed border-border p-3">
              <p className="text-sm font-medium">Hello {firstName}.</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Ask me anything about what you can already see in here. I read the same records
                your login does — nothing more — and I cannot change anything.
              </p>
            </div>
          )}

          {exchanges.map((row) =>
            row.role === 'user' ? (
              <div key={row.id} className="flex justify-end">
                <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm whitespace-pre-wrap text-primary-foreground">
                  {row.body}
                </p>
              </div>
            ) : (
              <div key={row.id} className="space-y-1">
                <p className="text-sm whitespace-pre-wrap">
                  {row.body.replace(/\*\*/g, '')}
                  {busy && !row.body && !row.error && (
                    <Loader2 className="inline size-3.5 animate-spin text-muted-foreground" aria-hidden />
                  )}
                </p>

                {row.tools && row.tools.length > 0 && (
                  <p className="text-[0.7rem] text-muted-foreground">
                    Read: {[...new Set(row.tools)].map((tool) => tool.replace(/_/g, ' ')).join(', ')}
                  </p>
                )}

                {row.error && <p className="text-xs text-destructive">{row.error}</p>}

                {row.messageId && !row.error && (
                  <div className="flex items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      aria-label="This answer was right"
                      onClick={() => rate(row.messageId!, 'up')}
                      className={cn(
                        'rounded p-1 text-muted-foreground hover:bg-muted',
                        row.verdict === 'up' && 'text-success-strong',
                      )}
                    >
                      <ThumbsUp className="size-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label="This answer was wrong"
                      onClick={() => rate(row.messageId!, 'down')}
                      className={cn(
                        'rounded p-1 text-muted-foreground hover:bg-muted',
                        row.verdict === 'down' && 'text-destructive',
                      )}
                    >
                      <ThumbsDown className="size-3.5" aria-hidden />
                    </button>
                  </div>
                )}
              </div>
            ),
          )}

          {/* What it is doing, while it is doing it. */}
          {runningTool && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" aria-hidden />
              Looking up {runningTool.replace(/_/g, ' ')}…
            </p>
          )}
          {!runningTool && thinking && (
            <p className="line-clamp-2 text-xs text-muted-foreground italic">{thinking}</p>
          )}

          {learned && (
            <p className="flex items-center gap-1.5 text-[0.7rem] text-muted-foreground">
              <Brain className="size-3" aria-hidden />
              {learned}
            </p>
          )}

          {fault && (
            <p className="rounded-md bg-destructive-subtle px-2 py-1.5 text-xs text-destructive">
              {fault}
            </p>
          )}

          <div ref={bottom} />
        </div>
      </ScrollArea>

      {/* ── Composer ───────────────────────────────────────────────────── */}
      <div className="border-t border-border p-2">
        <div className="flex items-end gap-1.5">
          <textarea
            ref={input}
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              /* Enter sends; Shift+Enter is a new line. The same rule as the
                 chat composer in this product, so the two do not disagree. */
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void ask(draft);
              }
            }}
            placeholder={dictation.listening ? 'Listening…' : 'Ask about this screen…'}
            disabled={busy}
            className={cn(
              'max-h-28 min-h-9 flex-1 resize-none rounded-md border border-input bg-background px-2.5 py-2 text-sm',
              'placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              'disabled:opacity-60',
            )}
          />

          {/* Rendered only where the API exists — Firefox has no recogniser,
              and a mic button that does nothing is worse than none. */}
          {dictation.supported && (
            <Button
              type="button"
              variant={dictation.listening ? 'default' : 'outline'}
              size="icon"
              className="size-9 shrink-0"
              aria-label={dictation.listening ? 'Stop dictating' : 'Dictate a question'}
              onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
              disabled={busy}
            >
              {dictation.listening ? (
                <MicOff className="size-4" aria-hidden />
              ) : (
                <Mic className="size-4" aria-hidden />
              )}
            </Button>
          )}

          <Button
            type="button"
            size="icon"
            className="size-9 shrink-0"
            aria-label="Send"
            onClick={() => void ask(draft)}
            disabled={busy || draft.trim().length === 0}
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Send className="size-4" aria-hidden />
            )}
          </Button>
        </div>

        <div className="flex items-center justify-between px-1 pt-1">
          <p className="text-[0.65rem] text-muted-foreground">
            Reads only what you can see · cannot change anything
          </p>
          {exchanges.length > 0 && (
            <button
              type="button"
              className="text-[0.65rem] text-muted-foreground underline underline-offset-2"
              onClick={() => {
                setThreadId(null);
                setExchanges([]);
                setFault(null);
                setLearned(null);
              }}
            >
              New
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
