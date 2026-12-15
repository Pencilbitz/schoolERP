import type { Metadata } from 'next';
import Link from 'next/link';
import { Check, CheckCheck, CircleAlert, Eye, FileText, Paperclip, Reply, Send, Ticket, User } from '@/components/icon-set';
// EmptyState is a client component: its icon must come from the client re-export.
import { MessageCircle } from '@/components/icons';

import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/shared/states';
import { PageHeader } from '@/components/shared/page-header';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatDateTime } from '@/lib/format';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { viewLinks } from '@/lib/messaging/whatsapp-media';
import { whatsappFailureHelp } from '@/lib/messaging/whatsapp-errors';
import { cn } from '@/lib/utils';

import { RefetchFileButton } from './refetch-file-button';
import { ReplyBox } from './reply-box';
import { TicketMenuSwitch } from './ticket-menu-switch';

export const metadata: Metadata = { title: 'WhatsApp conversations' };

/**
 * What the school sent on WhatsApp, what became of it, and what parents said
 * back (0660).
 *
 * One conversation per phone number, newest first; open one to read it as a
 * chat. Sent messages carry their tick: sent ✓, delivered ✓✓, read ✓✓ (blue),
 * or failed with WhatsApp's reason. Replies come from `whatsapp_inbound`,
 * written by `/api/messaging/springedge-whatsapp`.
 *
 * ── What it reads ───────────────────────────────────────────────────────────
 * The last 30 days of both, through the person's own session: RLS on
 * `message_log` and `whatsapp_inbound` is the communication permission, and
 * the explicit school filter keeps a super admin visiting a school to that
 * school. A number is keyed on its last ten digits, because `message_log`
 * keeps the number as the sender was given it and WhatsApp reports it with
 * the country code.
 */

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const ROWS = 1000;

type Outbound = {
  kind: 'out';
  id: string;
  at: string;
  text: string | null;
  status: 'sent' | 'failed' | 'skipped';
  error: string | null;
  deliveredAt: string | null;
  readAt: string | null;
};

type Inbound = {
  kind: 'in';
  id: string;
  at: string;
  text: string | null;
  type: string;
  isReply: boolean;
  /** 0680 — our copy of a file they sent, its kind, or why there is none. */
  mediaPath: string | null;
  mime: string | null;
  fileName: string | null;
  mediaError: string | null;
};

type Item = Outbound | Inbound;

interface Conversation {
  key: string;
  number: string;
  name: string | null;
  lastAt: string;
  last: Item;
  replies: number;
  failed: number;
  items: Item[];
}

/** The oldest message shown. Read per request; a server page renders once. */
const windowStart = () => new Date(Date.now() - WINDOW_MS).toISOString();

/**
 * How long the parent's 24-hour window has left, in words, or null when shut.
 * Measured from their latest message; the reply action checks it again.
 */
function replyWindowLeft(conversation: Conversation): string | null {
  const last = conversation.items
    .filter((item) => item.kind === 'in')
    .reduce<string | null>((latest, item) => (!latest || item.at > latest ? item.at : latest), null);
  if (!last) return null;
  const left = new Date(last).getTime() + 24 * 60 * 60 * 1000 - 60_000 - Date.now();
  if (left <= 0) return null;
  const hours = Math.floor(left / 3_600_000);
  const minutes = Math.floor((left % 3_600_000) / 60_000);
  return hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`;
}

const keyOf = (number: string) => number.replace(/\D/g, '').slice(-10);

export default async function WhatsappPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('communication');
  const params = await searchParams;
  const selected = typeof params.with === 'string' ? keyOf(params.with) : null;
  const supabase = await createClient();
  const since = windowStart();

  const [{ data: sent, error: sentError }, { data: received, error: receivedError }] =
    await Promise.all([
      supabase
        .from('message_log')
        .select('id, recipient, preview, status, error, delivered_at, read_at, created_at')
        .eq('school_id', session.schoolId)
        .eq('channel', 'whatsapp')
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(ROWS),
      supabase
        .from('whatsapp_inbound')
        .select('id, from_number, contact_name, message_type, body, in_reply_to, received_at, media, media_path, media_error')
        .eq('school_id', session.schoolId)
        .gte('received_at', since)
        .order('received_at', { ascending: false })
        .limit(ROWS),
    ]);

  const conversations = new Map<string, Conversation>();
  const add = (number: string, name: string | null, item: Item) => {
    const key = keyOf(number);
    if (!key) return;
    let conversation = conversations.get(key);
    if (!conversation) {
      conversation = { key, number, name, lastAt: item.at, last: item, replies: 0, failed: 0, items: [] };
      conversations.set(key, conversation);
    }
    conversation.items.push(item);
    if (!conversation.name && name) conversation.name = name;
    if (item.at > conversation.lastAt) {
      conversation.lastAt = item.at;
      conversation.last = item;
    }
    if (item.kind === 'in') conversation.replies += 1;
    if (item.kind === 'out' && item.status !== 'sent') conversation.failed += 1;
  };

  for (const row of sent ?? []) {
    add(row.recipient, null, {
      kind: 'out',
      id: row.id,
      at: row.created_at,
      text: row.preview,
      status: row.status,
      error: row.error,
      deliveredAt: row.delivered_at ?? null,
      readAt: row.read_at ?? null,
    });
  }
  for (const row of received ?? []) {
    add(row.from_number, row.contact_name, {
      kind: 'in',
      id: row.id,
      at: row.received_at,
      text: row.body,
      type: row.message_type,
      isReply: Boolean(row.in_reply_to),
      mediaPath: row.media_path ?? null,
      mime: typeof (row.media as Record<string, unknown> | null)?.mime_type === 'string'
        ? String((row.media as Record<string, unknown>).mime_type)
        : null,
      fileName: typeof (row.media as Record<string, unknown> | null)?.filename === 'string'
        ? String((row.media as Record<string, unknown>).filename)
        : null,
      mediaError: row.media_error ?? null,
    });
  }

  const list = [...conversations.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));

  /*
    The school's own name for each number, from its guardians. Asked about the
    numbers on screen only, in every spelling the guardian record may use.
  */
  const shown = list.slice(0, 200);
  if (shown.length > 0) {
    const spellings = shown.flatMap(({ key }) => [key, `+91${key}`, `91${key}`, `0${key}`]);
    const { data: guardians } = await supabase
      .from('guardians')
      .select('full_name, phone')
      .eq('school_id', session.schoolId)
      .in('phone', spellings);
    for (const guardian of guardians ?? []) {
      const conversation = conversations.get(keyOf(guardian.phone));
      if (conversation) conversation.name = guardian.full_name;
    }
  }

  const filter = params.show === 'replies' || params.show === 'failed' ? params.show : 'all';
  const visible = list.filter((c) =>
    filter === 'replies' ? c.replies > 0 : filter === 'failed' ? c.failed > 0 : true,
  );

  const outbound = (sent ?? []).length;
  const totals = {
    sent: outbound,
    delivered: (sent ?? []).filter((row) => row.delivered_at || row.read_at).length,
    read: (sent ?? []).filter((row) => row.read_at).length,
    failed: (sent ?? []).filter((row) => row.status !== 'sent').length,
    replies: (received ?? []).length,
  };

  const open = selected ? conversations.get(selected) ?? null : null;
  const canReply = await canEditNow(session, 'communication');

  /*
    The ticket menu (0665): the school's switch, whether there is anything to
    offer, and the tickets this parent raised on WhatsApp. The tickets are read
    under the person's own session, so somebody without the helpdesk sees none.
  */
  const [{ data: settings }, { count: queuesOpen }, { data: chatTickets }] = await Promise.all([
    supabase.from('school_settings').select('whatsapp_ticket_menu').eq('school_id', session.schoolId).maybeSingle(),
    supabase
      .from('ticket_queues')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', session.schoolId)
      .eq('is_active', true)
      .eq('open_to_parents', true),
    open
      ? supabase
          .from('tickets')
          .select('id, ticket_no, subject, status')
          .eq('school_id', session.schoolId)
          .like('whatsapp_number', `%${open.key}`)
          .order('created_at', { ascending: false })
          .limit(5)
      : Promise.resolve({ data: [] as { id: string; ticket_no: string; subject: string; status: string }[] }),
  ]);
  const thread = open ? [...open.items].sort((a, b) => (a.at < b.at ? -1 : 1)) : [];
  // Links to the files in the open conversation, signed after RLS let this
  // person read the rows (0680). An hour; the page is reloaded long before.
  const fileLinks = await viewLinks(
    createAdminClient(),
    thread.flatMap((item) => (item.kind === 'in' && item.mediaPath ? [item.mediaPath] : [])),
  );
  const loadError = sentError?.message ?? receivedError?.message ?? null;
  const link = (next: { with?: string | null; show?: string }) => {
    const query = new URLSearchParams();
    const show = next.show ?? filter;
    if (show !== 'all') query.set('show', show);
    const chosen = next.with === undefined ? selected : next.with;
    if (chosen) query.set('with', chosen);
    const text = query.toString();
    return `/communication/whatsapp${text ? `?${text}` : ''}`;
  };

  return (
    <>
      <PageHeader
        title="WhatsApp conversations"
        description="Messages sent on WhatsApp in the last 30 days, whether they were delivered and read, and what parents replied."
        breadcrumbs={[
          { label: 'Communication', href: '/communication' },
          { label: 'WhatsApp' },
        ]}
        actions={
          <TicketMenuSwitch
            enabled={settings?.whatsapp_ticket_menu !== false}
            canEdit={canReply}
            queuesOpen={queuesOpen ?? 0}
          />
        }
      />

      {loadError ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load WhatsApp messages: {loadError}
        </p>
      ) : list.length === 0 ? (
        <EmptyState
          icon={MessageCircle}
          title="No WhatsApp messages yet"
          description="Messages the school sends on WhatsApp, and parents' replies, will appear here."
        />
      ) : (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Stat label="Sent" value={totals.sent} icon={Send} />
            <Stat label="Delivered" value={totals.delivered} icon={CheckCheck} share={totals.sent} />
            <Stat label="Read" value={totals.read} icon={Eye} share={totals.sent} tone="text-info-strong" />
            <Stat label="Failed" value={totals.failed} icon={CircleAlert} share={totals.sent} tone="text-destructive" />
            <Stat label="Replies" value={totals.replies} icon={Reply} tone="text-success-strong" />
          </dl>

          <div className="grid gap-4 lg:grid-cols-[minmax(17rem,24rem)_1fr]">
            <div
              className={cn(
                'flex max-h-[72vh] flex-col overflow-hidden rounded-card border border-card-border bg-card',
                open && 'hidden lg:flex',
              )}
            >
              <div className="flex gap-1.5 border-b border-border p-2" role="group" aria-label="Show">
                {(
                  [
                    ['all', `All (${list.length})`],
                    ['replies', `With replies (${list.filter((c) => c.replies > 0).length})`],
                    ['failed', `Failed (${list.filter((c) => c.failed > 0).length})`],
                  ] as const
                ).map(([value, label]) => (
                  <Link
                    key={value}
                    href={link({ show: value })}
                    aria-current={filter === value ? 'page' : undefined}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium',
                      filter === value
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-accent',
                    )}
                  >
                    {label}
                  </Link>
                ))}
              </div>
              <nav aria-label="Conversations" className="overflow-y-auto">
                {visible.length === 0 ? (
                  <p className="p-6 text-center text-sm text-muted-foreground">Nothing here.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {visible.map((conversation) => {
                      const title = conversation.name ?? `+${conversation.number.replace(/\D/g, '')}`;
                      const last = conversation.last;
                      return (
                        <li key={conversation.key}>
                          <Link
                            href={link({ with: conversation.key })}
                            aria-current={conversation.key === selected ? 'page' : undefined}
                            className={cn(
                              'flex gap-3 px-3 py-3 text-sm hover:bg-accent',
                              conversation.key === selected && 'bg-accent',
                            )}
                          >
                            <Avatar name={conversation.name} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="truncate font-medium">{title}</span>
                                <span className="shrink-0 text-[11px] text-muted-foreground">
                                  {shortTime(conversation.lastAt)}
                                </span>
                              </div>
                              <p
                                className={cn(
                                  'mt-0.5 flex items-center gap-1 truncate text-muted-foreground',
                                  last.kind === 'in' && 'font-medium text-foreground',
                                  last.kind === 'out' && last.status !== 'sent' && 'text-destructive',
                                )}
                              >
                                {last.kind === 'out' && <Ticks item={last} compact />}
                                <span className="truncate">
                                  {last.text ?? `[${last.kind === 'in' ? last.type : 'message'}]`}
                                </span>
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-1">
                              {conversation.replies > 0 && (
                                <span className="rounded-full bg-success px-1.5 text-[11px] font-semibold leading-5 text-white">
                                  {conversation.replies}
                                </span>
                              )}
                              {conversation.failed > 0 && (
                                <CircleAlert className="size-4 text-destructive" aria-label={`${conversation.failed} failed`} />
                              )}
                            </div>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </nav>
            </div>

            <section
              aria-label="Conversation"
              className={cn(
                'flex min-h-[24rem] flex-col overflow-hidden rounded-card border border-card-border bg-card',
                !open && 'hidden lg:flex',
              )}
            >
              {open ? (
                <>
                  <header className="flex items-center gap-3 border-b border-border px-4 py-3">
                    <Link href={link({ with: null })} className="text-sm text-primary-strong lg:hidden" aria-label="All conversations">
                      ←
                    </Link>
                    <Avatar name={open.name} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{open.name ?? 'Unknown contact'}</p>
                      <p className="text-xs text-muted-foreground">+{open.number.replace(/\D/g, '')}</p>
                    </div>
                    <div className="flex gap-1.5">
                      {open.replies > 0 && <Badge variant="success">{open.replies} {open.replies === 1 ? 'reply' : 'replies'}</Badge>}
                      {open.failed > 0 && <Badge variant="destructive">{open.failed} failed</Badge>}
                    </div>
                  </header>
                  {(chatTickets ?? []).length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2 text-xs">
                      <Ticket className="size-3.5 text-muted-foreground" aria-hidden />
                      <span className="text-muted-foreground">Raised here:</span>
                      {(chatTickets ?? []).map((ticket) => (
                        <Link
                          key={ticket.id}
                          href={`/helpdesk/${ticket.id}`}
                          title={ticket.subject}
                          className="rounded-md border border-border bg-muted/50 px-2 py-0.5 font-medium hover:bg-accent"
                        >
                          {ticket.ticket_no} · {ticket.status.replace(/_/g, ' ')}
                        </Link>
                      ))}
                    </div>
                  )}
                  <ol className="flex max-h-[64vh] flex-1 flex-col gap-2 overflow-y-auto bg-[#efeae2] p-4 dark:bg-muted/40">
                    {thread.map((item, index) => {
                      const day = dayLabel(item.at);
                      const newDay = index === 0 || dayLabel(thread[index - 1].at) !== day;
                      const failed = item.kind === 'out' && item.status !== 'sent';
                      const help = failed && item.kind === 'out' ? whatsappFailureHelp(item.error) : null;
                      return (
                        <li key={`${item.kind}-${item.id}`} className="flex flex-col">
                          {newDay && (
                            <span className="mx-auto my-2 rounded-md bg-card px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground shadow-sm">
                              {day}
                            </span>
                          )}
                          <div
                            className={cn(
                              'max-w-[82%] rounded-lg px-3 py-2 text-sm shadow-sm',
                              item.kind === 'out'
                                ? 'self-end rounded-tr-none bg-[#d9fdd3] text-neutral-900 dark:bg-primary-subtle dark:text-primary-subtle-foreground'
                                : 'self-start rounded-tl-none bg-white text-neutral-900 dark:bg-card dark:text-foreground',
                              failed && 'ring-1 ring-destructive/50',
                            )}
                          >
                            {item.kind === 'in' && item.isReply && (
                              <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-success-strong">
                                <Reply className="size-3" aria-hidden /> Replied to your message
                              </p>
                            )}
                            {item.kind === 'in' && FILE_KINDS.has(item.type) && (
                              <FileView item={item} link={item.mediaPath ? fileLinks.get(item.mediaPath) ?? null : null} />
                            )}
                            {(item.text || !(item.kind === 'in' && FILE_KINDS.has(item.type))) && (
                              <p className="whitespace-pre-wrap break-words">
                                {item.text ?? (
                                  <span className="italic opacity-70">[{item.kind === 'in' ? item.type : 'message'}]</span>
                                )}
                              </p>
                            )}
                            <p className="mt-1 flex items-center justify-end gap-1.5 text-[11px] opacity-70">
                              <time dateTime={item.at}>{clock(item.at)}</time>
                              {item.kind === 'out' && <Ticks item={item} />}
                            </p>
                            {failed && item.kind === 'out' && (
                              <div className="mt-2 rounded-md border border-destructive/30 bg-destructive-subtle p-2 text-xs text-destructive">
                                <p className="flex items-center gap-1 font-semibold">
                                  <CircleAlert className="size-3.5" aria-hidden />
                                  {item.status === 'skipped' ? 'Not sent' : 'Not delivered'}
                                </p>
                                {help && <p className="mt-1">{help}</p>}
                                {item.error && (
                                  <p className={cn('mt-1 break-words', help && 'opacity-75')}>
                                    {help ? 'WhatsApp said: ' : ''}
                                    {item.error}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                  <ReplyBox
                    to={open.key}
                    schoolId={session.schoolId}
                    windowLeft={replyWindowLeft(open)}
                    canReply={canReply}
                  />
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted-foreground">
                  <MessageCircle className="size-8 opacity-40" aria-hidden />
                  Choose a conversation to read it.
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}

function Stat({
  label,
  value,
  icon: Icon,
  share,
  tone,
}: {
  label: string;
  value: number;
  icon: typeof Send;
  share?: number;
  tone?: string;
}) {
  return (
    // The app's figure tile (2026-12-15), kept as a <dt>/<dd> pair.
    <div className="relative border border-paper-border bg-paper px-4 pt-3.5 pb-3 rounded-xl shadow-[var(--paper-shadow)]">
      <span aria-hidden className="absolute top-0 left-4 h-[3px] w-8 bg-primary" />
      <dt className="flex items-start justify-between gap-3 text-[0.8125rem] font-medium text-muted-foreground">
        {label}
        <span className="flex size-7 shrink-0 items-center justify-center bg-primary-subtle" aria-hidden>
          <Icon className={cn('size-4', tone ?? 'text-primary-subtle-foreground')} />
        </span>
      </dt>
      <dd className={cn('mt-2 text-2xl leading-none font-semibold tracking-tight tabular-nums', tone)}>
        {value}
        {share ? (
          <span className="ml-1.5 text-xs font-normal text-muted-foreground">
            {Math.round((value / share) * 100)}%
          </span>
        ) : null}
      </dd>
    </div>
  );
}

function Avatar({ name }: { name: string | null }) {
  const initials = (name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground"
    >
      {initials || <User className="size-4" />}
    </span>
  );
}

const IST = 'Asia/Kolkata';
const clock = (at: string) =>
  new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: IST });
const dayLabel = (at: string) =>
  new Date(at).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: IST });
const shortTime = (at: string) =>
  dayLabel(at) === dayLabel(new Date().toISOString()) ? clock(at) : dayLabel(at);

/** WhatsApp's own ticks, in words as well, so the meaning does not rest on colour. */
function Ticks({ item, compact = false }: { item: Outbound; compact?: boolean }) {
  const word = (text: string) => (compact ? <span className="sr-only">{text}</span> : <span>{text}</span>);
  if (item.status === 'failed') {
    return <span className="flex items-center gap-0.5 font-medium text-destructive"><CircleAlert className="size-3.5" aria-hidden />{word('Failed')}</span>;
  }
  if (item.status === 'skipped') {
    return <span className="flex items-center gap-0.5 font-medium text-warning-foreground"><CircleAlert className="size-3.5" aria-hidden />{word('Not sent')}</span>;
  }
  if (item.readAt) {
    return (
      <span className="flex items-center gap-0.5 font-medium text-sky-600" title={`Read ${formatDateTime(item.readAt)}`}>
        <CheckCheck className="size-3.5" aria-hidden />{word('Read')}
      </span>
    );
  }
  if (item.deliveredAt) {
    return (
      <span className="flex items-center gap-0.5" title={`Delivered ${formatDateTime(item.deliveredAt)}`}>
        <CheckCheck className="size-3.5" aria-hidden />{word('Delivered')}
      </span>
    );
  }
  return <span className="flex items-center gap-0.5"><Check className="size-3.5" aria-hidden />{word('Sent')}</span>;
}

const FILE_KINDS = new Set(['image', 'document', 'audio', 'video', 'sticker']);

/** A parent's photo, voice note, video or document, as WhatsApp shows it. */
function FileView({ item, link }: { item: Inbound; link: string | null }) {
  if (!link) {
    const what =
      item.type === 'audio' ? 'Voice note' : item.type === 'image' ? 'Photo' : item.type[0].toUpperCase() + item.type.slice(1);
    // The webhook stores the file or the reason before it answers, so
    // neither means it is still on its way.
    const fresh = !item.mediaError;
    return (
      <div
        className="mb-1 rounded-md border border-dashed border-border bg-background/60 px-2 py-1.5 text-xs"
        title={item.mediaError ?? undefined}
      >
        <p className="flex items-center gap-1.5 font-medium">
          <Paperclip className="size-3.5 shrink-0" aria-hidden />
          {what}
          {item.fileName ? ` — ${item.fileName}` : ''}
        </p>
        {fresh ? (
          <p className="mt-0.5 opacity-80">Loading the file…</p>
        ) : (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="opacity-80">Can’t open it here yet — the file did not come through from WhatsApp.</span>
            <RefetchFileButton id={item.id} />
          </div>
        )}
      </div>
    );
  }
  if (item.type === 'image' || item.type === 'sticker') {
    return (
      <a href={link} target="_blank" rel="noreferrer" className="mb-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed link that expires; next/image would cache it */}
        <img src={link} alt={item.text ?? 'Photo from the parent'} className="max-h-64 rounded-md object-contain" />
      </a>
    );
  }
  if (item.type === 'audio') return <audio controls src={link} className="mb-1 w-64 max-w-full" />;
  if (item.type === 'video') return <video controls src={link} className="mb-1 max-h-64 rounded-md" />;
  return (
    <a
      href={link}
      target="_blank"
      rel="noreferrer"
      className="mb-1 flex items-center gap-2 rounded-md bg-background/70 px-2 py-2 text-sm font-medium hover:underline"
    >
      <FileText className="size-4 shrink-0" aria-hidden />
      {item.fileName ?? 'Document'}
    </a>
  );
}
