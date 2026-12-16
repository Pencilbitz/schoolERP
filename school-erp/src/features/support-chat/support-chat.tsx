'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { CheckCircle2, FileText, Headset, Loader2, Paperclip, Send, Star, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { BRAND_COMPANY } from '@/lib/brand';
import { createClient } from '@/lib/supabase/client';
import type { Json } from '@/types/database';
import { cn } from '@/lib/utils';

/**
 * Chat with SchoolDemo support (0702), from any page.
 *
 * A "SchoolDemo Support" button in the top app bar opens a panel. The panel
 * is portalled to <body>: the header's backdrop-filter would otherwise become
 * the containing block for its `fixed` position and clip it to the bar. Everything goes through the
 * `support_chat_*` functions, which answer only for the signed-in person and
 * never return the team's internal notes. Each message carries the page it was
 * written on — the team sees where somebody is stuck without asking.
 *
 * Replies arrive by polling every few seconds while the panel is open (and
 * slowly while it is shut, for the unread dot): one small RPC, no channel to
 * keep alive.
 *
 * Once the team closes the chat — or the person ends it — it asks for a
 * rating and a sentence, once.
 */

interface ChatTicket {
  id: string;
  reference: string | null;
  status: 'open' | 'pending' | 'resolved' | 'closed';
  rating: number | null;
  feedback: string | null;
  ratedAt: string | null;
  createdAt: string;
  closedAt: string | null;
}

interface ChatAttachment {
  path: string;
  name: string;
  type: string;
  size: number;
}

interface ChatMessage {
  id: string;
  body: string;
  mine: boolean;
  author: string | null;
  at: string;
  /** 0708 — files on the message, in the private `support-attachments` bucket. */
  attachments?: ChatAttachment[];
}

/** A file picked in the composer: uploading, uploaded, or refused. */
interface PickedFile {
  key: string;
  name: string;
  done: ChatAttachment | null;
  error: string | null;
}

const BUCKET = 'support-attachments';
const MAX_FILES = 5;
const MAX_BYTES = 15 * 1024 * 1024;
const ACCEPT = 'image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,video/mp4,video/quicktime,video/webm';
const LINK_SECONDS = 60 * 60;

function isCaption(body: string): boolean {
  return /^📎 (Attachment|\d+ attachments)$/.test(body.trim());
}

interface ChatState {
  ticket: ChatTicket | null;
  messages: ChatMessage[];
}

const OPEN_POLL_MS = 4_000;
const SHUT_POLL_MS = 60_000;

function where(pathname: string): Record<string, string> {
  if (typeof window === 'undefined') return { path: pathname };
  return {
    path: pathname,
    url: window.location.href,
    title: document.title,
    userAgent: navigator.userAgent,
    platform: 'web',
    viewport: `${window.innerWidth}×${window.innerHeight}`,
    language: navigator.language,
  };
}

function refusal(error: { message?: string } | null): string {
  const text = error?.message ?? 'Something went wrong.';
  return text.replace(/^[A-Z_]+:\s*/, '');
}

function time(at: string): string {
  return new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

export function SupportChat({ greetingName }: { greetingName?: string | null }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState<ChatState>({ ticket: null, messages: [] });
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(0);
  const [fresh, setFresh] = useState(false); // "start a new chat" after a closed one
  const bottom = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  const picker = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<PickedFile[]>([]);
  // Signed links for the files in the chat, minted as they first appear.
  const [links, setLinks] = useState<Record<string, string>>({});
  const signedRef = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    // A background tab, or one whose session has lapsed, would only poll as
    // anon and be refused: skip until the tab is seen and signed in again.
    if (document.visibilityState === 'hidden' && !openRef.current) return;
    const supabase = createClient();
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) return;
    const { data, error: loadError } = await supabase.rpc('support_chat_mine');
    if (loadError) return;
    const next = (data ?? { ticket: null, messages: [] }) as unknown as ChatState;
    const messages = next.messages ?? [];
    setChat({ ticket: next.ticket ?? null, messages });
    const paths = messages.flatMap((message) => (message.attachments ?? []).map((a) => a.path));
    if (paths.length) {
      const missing = paths.filter((path) => !signedRef.current.has(path));
      if (missing.length) {
        for (const path of missing) signedRef.current.add(path);
        const { data: signed } = await createClient().storage.from(BUCKET).createSignedUrls(missing, LINK_SECONDS);
        const add: Record<string, string> = {};
        for (const item of signed ?? []) if (item.path && item.signedUrl) add[item.path] = item.signedUrl;
        if (Object.keys(add).length) setLinks((now) => ({ ...now, ...add }));
      }
    }
    // While the panel is open, what arrives is read as it arrives.
    if (openRef.current) setSeen(messages.filter((message) => !message.mine).length);
  }, []);

  useEffect(() => {
    openRef.current = open;
    const first = setTimeout(() => void load(), 0);
    const timer = setInterval(() => void load(), open ? OPEN_POLL_MS : SHUT_POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load, open]);

  const theirs = chat.messages.filter((message) => !message.mine).length;
  const unread = !open && theirs > seen;

  useEffect(() => {
    if (open) bottom.current?.scrollIntoView({ block: 'end' });
  }, [open, chat.messages.length]);

  const ticket = chat.ticket;
  const live = ticket && (ticket.status === 'open' || ticket.status === 'pending');
  const closed = ticket && !live && !fresh;
  const messages = closed || live ? chat.messages : [];

  const uploading = files.some((file) => !file.done && !file.error);
  const ready = files.filter((file) => file.done).map((file) => file.done!);

  async function pick(list: FileList | null) {
    if (!list) return;
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    const uid = auth.user?.id;
    if (!uid) return;
    const chosen = Array.from(list).slice(0, Math.max(0, MAX_FILES - files.length));
    const picked = chosen.map((file) => ({
      file,
      item: {
        key: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`,
        name: file.name,
        done: null,
        error: file.size > MAX_BYTES ? 'Over 15 MB' : null,
      } as PickedFile,
    }));
    setFiles((current) => [...current, ...picked.map((p) => p.item)]);
    for (const { file, item } of picked) {
      if (item.error) continue;
      const safe = file.name.replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, '-').slice(-120) || 'file';
      const path = `${uid}/${crypto.randomUUID()}-${safe}`;
      const type = file.type || 'application/octet-stream';
      void supabase.storage
        .from(BUCKET)
        .upload(path, file, { contentType: type, upsert: false })
        .then(({ error: uploadError }) =>
          setFiles((current) =>
            current.map((f) =>
              f.key !== item.key
                ? f
                : uploadError
                  ? { ...f, error: /mime/i.test(uploadError.message) ? 'File type not allowed' : 'Upload failed' }
                  : { ...f, done: { path, name: file.name, type, size: file.size } },
            ),
          ),
        );
    }
  }

  async function send() {
    const body = draft.trim();
    if ((!body && ready.length === 0) || busy || uploading) return;
    setBusy(true);
    setError(null);
    const { error: sendError } = await createClient().rpc('support_chat_send', {
      p_body: body,
      p_context: where(pathname),
      p_source: 'web',
      ...(ready.length ? { p_attachments: ready as unknown as Json } : {}),
    });
    setBusy(false);
    if (sendError) {
      setError(refusal(sendError));
      return;
    }
    setDraft('');
    setFiles([]);
    setFresh(false);
    await load();
  }

  async function end() {
    if (!ticket || busy) return;
    setBusy(true);
    const { error: endError } = await createClient().rpc('support_chat_end', { p_ticket: ticket.id });
    setBusy(false);
    if (endError) setError(refusal(endError));
    await load();
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        onClick={() => {
          setSeen(theirs);
          setOpen((value) => !value);
        }}
        aria-label={open ? 'Close SchoolDemo Support' : 'Chat with SchoolDemo Support'}
        aria-expanded={open}
        className={cn('relative h-9 shrink-0 gap-1.5 px-2 sm:px-2.5', open && 'bg-accent')}
      >
        <Headset className="size-4" aria-hidden />
        <span className="hidden text-sm font-medium md:inline">SchoolDemo Support</span>
        {unread && <span className="absolute top-1 right-1 size-2.5 rounded-full bg-rose-500 ring-2 ring-white" />}
      </Button>

      {open && typeof document !== 'undefined' && createPortal(
        <section
          aria-label="SchoolDemo support chat"
          className="bg-card fixed top-16 right-4 z-50 flex h-[min(34rem,calc(100dvh-5rem))] w-[min(23rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border shadow-2xl lg:right-6"
        >
          <header className="bg-primary text-primary-foreground flex items-center gap-3 px-4 py-3">
            <span className="flex size-9 items-center justify-center rounded-full bg-white/15">
              <Headset className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">SchoolDemo Support</p>
              <p className="truncate text-xs opacity-80">
                {live ? `Chat ${ticket?.reference ?? ''} · we usually reply within minutes` : `${BRAND_COMPANY} · ask us anything`}
              </p>
            </div>
            {live && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={end}
                disabled={busy}
                className="text-primary-foreground h-7 px-2 text-xs hover:bg-white/15"
              >
                End chat
              </Button>
            )}
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={() => setOpen(false)}
              aria-label="Close SchoolDemo Support"
              className="text-primary-foreground size-7 hover:bg-white/15"
            >
              <X className="size-4" />
            </Button>
          </header>

          <div className="flex-1 space-y-2 overflow-y-auto px-3 py-3">
            {messages.length === 0 && (
              <div className="text-muted-foreground px-2 py-6 text-center text-sm">
                <p className="text-foreground font-medium">Hi{greetingName ? ` ${greetingName.split(' ')[0]}` : ''} 👋</p>
                <p className="mt-1">
                  Tell us what you need help with. Our team sees which page you are on, so you need not explain where.
                </p>
              </div>
            )}
            {messages.map((message) => (
              <div key={message.id} className={cn('flex', message.mine ? 'justify-end' : 'justify-start')}>
                <div
                  className={cn(
                    'max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap',
                    message.mine ? 'bg-primary text-primary-foreground rounded-br-sm' : 'bg-muted rounded-bl-sm',
                  )}
                >
                  {!message.mine && message.author && <p className="mb-0.5 text-[11px] font-semibold opacity-70">{message.author}</p>}
                  {(message.attachments ?? []).map((file) => (
                    <AttachmentLink key={file.path} file={file} url={links[file.path]} mine={message.mine} />
                  ))}
                  {!(message.attachments?.length && isCaption(message.body)) && message.body}
                  <p className={cn('mt-0.5 text-right text-[10px]', message.mine ? 'opacity-70' : 'text-muted-foreground')}>
                    {time(message.at)}
                  </p>
                </div>
              </div>
            ))}
            {closed && ticket && <Rate ticket={ticket} onDone={load} onNew={() => setFresh(true)} />}
            <div ref={bottom} />
          </div>

          {!closed && (
            <form
              className="border-t p-2"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              {error && <p className="text-destructive px-1 pb-1 text-xs">{error}</p>}
              {files.length > 0 && (
                <div className="flex flex-wrap gap-1 px-1 pb-1.5">
                  {files.map((file) => (
                    <span
                      key={file.key}
                      className={cn(
                        'bg-muted inline-flex max-w-[10rem] items-center gap-1 rounded-full px-2 py-0.5 text-[11px]',
                        file.error && 'bg-destructive/10 text-destructive',
                      )}
                      title={file.error ?? file.name}
                    >
                      {!file.done && !file.error ? <Loader2 className="size-3 animate-spin" /> : <FileText className="size-3" />}
                      <span className="truncate">{file.error ? `${file.name}: ${file.error}` : file.name}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${file.name}`}
                        onClick={() => setFiles((current) => current.filter((f) => f.key !== file.key))}
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-end gap-2">
                <input
                  ref={picker}
                  type="file"
                  multiple
                  accept={ACCEPT}
                  className="hidden"
                  onChange={(event) => {
                    void pick(event.target.files);
                    event.target.value = '';
                  }}
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label="Attach a file"
                  disabled={files.length >= MAX_FILES}
                  onClick={() => picker.current?.click()}
                >
                  <Paperclip className="size-4" />
                </Button>
                <Textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                  rows={1}
                  maxLength={4000}
                  placeholder="Type your message…"
                  className="max-h-32 min-h-10 resize-none"
                />
                <Button
                  type="submit"
                  size="icon"
                  disabled={busy || uploading || (!draft.trim() && ready.length === 0)}
                  aria-label="Send"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                </Button>
              </div>
            </form>
          )}
        </section>,
        document.body,
      )}
    </>
  );
}

/** A file in a message: a picture inline, anything else as a link. */
function AttachmentLink({ file, url, mine }: { file: ChatAttachment; url: string | undefined; mine: boolean }) {
  if (url && file.type.startsWith('image/')) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="mb-1 block overflow-hidden rounded-lg">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={file.name} className="max-h-56 w-full object-cover" loading="lazy" />
      </a>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className={cn(
        'mb-1 flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs',
        mine ? 'bg-white/15' : 'bg-background/70',
        !url && 'pointer-events-none opacity-60',
      )}
    >
      <FileText className="size-4 shrink-0" />
      <span className="truncate">{file.name}</span>
    </a>
  );
}

/** Stars and a sentence, once the chat is closed; then thanks, and a way to start again. */
function Rate({ ticket, onDone, onNew }: { ticket: ChatTicket; onDone: () => Promise<void>; onNew: () => void }) {
  const [stars, setStars] = useState(0);
  const [hover, setHover] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!stars) return;
    setBusy(true);
    setError(null);
    const { error: rateError } = await createClient().rpc('support_chat_rate', {
      p_ticket: ticket.id,
      p_rating: stars,
      p_feedback: feedback.trim() || null,
    });
    setBusy(false);
    if (rateError) {
      setError(refusal(rateError));
      return;
    }
    await onDone();
  }

  return (
    <div className="bg-muted/60 mt-3 space-y-3 rounded-xl border p-3 text-center">
      <p className="text-muted-foreground text-xs">This chat is closed.</p>
      {ticket.ratedAt ? (
        <div className="space-y-1">
          <CheckCircle2 className="mx-auto size-6 text-emerald-600" />
          <p className="text-sm font-medium">Thank you for your feedback!</p>
          <p className="text-amber-500">{'★'.repeat(ticket.rating ?? 0)}{'☆'.repeat(5 - (ticket.rating ?? 0))}</p>
        </div>
      ) : (
        <>
          <p className="text-sm font-medium">How did we do?</p>
          <div className="flex justify-center gap-1" onMouseLeave={() => setHover(0)}>
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                type="button"
                aria-label={`${value} star${value === 1 ? '' : 's'}`}
                onMouseEnter={() => setHover(value)}
                onClick={() => setStars(value)}
                className="rounded p-0.5 focus-visible:ring-2 focus-visible:outline-none"
              >
                <Star
                  className={cn(
                    'size-7 transition-colors',
                    (hover || stars) >= value ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/40',
                  )}
                />
              </button>
            ))}
          </div>
          {stars > 0 && (
            <>
              <Textarea
                value={feedback}
                onChange={(event) => setFeedback(event.target.value)}
                rows={2}
                maxLength={2000}
                placeholder={stars >= 4 ? 'What went well? (optional)' : 'What could we do better? (optional)'}
                className="bg-card text-sm"
              />
              {error && <p className="text-destructive text-xs">{error}</p>}
              <Button type="button" size="sm" onClick={submit} disabled={busy} className="w-full">
                {busy && <Loader2 className="size-4 animate-spin" />}
                Send feedback
              </Button>
            </>
          )}
        </>
      )}
      <Button type="button" size="sm" variant="outline" onClick={onNew} className="w-full">
        Start a new chat
      </Button>
    </div>
  );
}
