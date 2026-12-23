'use client';

import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  FileEdit,
  FilterX,
  Inbox,
  ListChecks,
  Loader2,
  MailOpen,
  Megaphone,
  MessageSquare,
  Pencil,
  Search,
  Send,
  Siren,
  Tag,
  Trash2,
  type AppIcon,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DeliveryHistoryView } from './delivery-history';
import { NoticeFeed, type FeedEngagement } from './notice-feed';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { CHANNEL_META, channelMeta } from './channel-style';
import { isOfferedChannel } from './schema';
import { dismissNotification, markRead } from '@/features/notifications/actions';
import { classifyFailure } from './failure';
import { describePurpose, describeReason, purposeModule } from './purpose';
import { formatDate, formatDateTime, formatRelative, titleCase } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { CommunicationRow, MessageLogRow, NotificationRow } from '@/types/database';

/* -------------------------------------------------------------------------- */
/* One shape for two kinds of post                                            */
/* -------------------------------------------------------------------------- */

/**
 * A campaign and an automated alert are different rows in different tables, and
 * a school does not care. Both are "a message this system sent on our behalf",
 * and the question asked of both is the same one: what went out, to whom, when.
 *
 * So they are mapped to one shape here rather than rendered by two tables that
 * drift apart. `kind` survives the mapping because the ACTIONS differ — a draft
 * campaign can be edited and sent, and a log row is a historical fact that
 * cannot be either.
 */
interface MailRow {
  id: string;
  subject: string;
  detail: string | null;
  tag: string | null;
  sender: string;
  /** Who wrote it. Null for anything this system sent on its own. */
  authorId: string | null;
  at: string | null;
  channels: string[];
  status: string;
  kind: 'campaign' | 'alert' | 'inbox';
  /**
   * Which table the row came out of.
   *
   * `kind` says which FOLDER a row belongs in; this says what it IS, and the
   * two stopped agreeing the moment the inbox began mixing notification-centre
   * rows with transport rows. Only the source can answer "may this be deleted"
   * — a person's own bell entry is theirs to clear, and a `message_log` row is
   * the audit trail that answers "was my child told", which nobody may tidy
   * away.
   */
  source: 'campaign' | 'log' | 'notification';
  /** Inbox only: whether this person has read it yet. */
  unread?: boolean;
  /** Inbox only: where the thing it is about lives. */
  href?: string | null;
  /** Inbox only: when this person opened it. The receipt's time. */
  readAt?: string | null;

  /* ── What the detail window shows, and the list does not ──────────────────
   *
   * `detail` is a one-line preview, truncated in the table. These are the
   * whole facts: the message as it was written, and the address it was
   * actually sent to. Carried on the row rather than re-fetched when the
   * window opens, because every one of them is already in hand — a second
   * round trip would buy nothing but a spinner. */

  /** The message itself, in full. */
  body: string | null;
  /** The number dialled or the address written to. Null for a campaign, which
   *  had hundreds — those are listed one per row by the delivery history. */
  recipient: string | null;
  provider: string | null;
  /** The gateway's own reference, which is what support asks for. */
  providerRef: string | null;
  /** The machine key behind the human subject — 'fee.reminder'. */
  purpose: string | null;
  scheduledFor: string | null;
  /** What the send achieved. Null for an alert, which is one message. */
  delivered: number | null;
  failed: number | null;
  /** The send left a note, such as a channel it could not use. The history shows it. */
  hasNote?: boolean;
  /**
   * Why it did not go, in the provider's own words.
   *
   * Only an alert has one: it is a single message, so there is a single
   * answer. A campaign's failures are per recipient and live in the delivery
   * history, which is why the failed count there is a link rather than a
   * sentence — four hundred people can fail for four hundred reasons.
   */
  reason: string | null;
}

export type Folder = 'inbox' | 'all' | 'notices' | 'sent' | 'scheduled' | 'drafts' | 'alerts';

/**
 * Whether a campaign is a NOTICE — the board — rather than a message.
 *
 * A campaign carrying only `notice` names no gateway and reaches nobody
 * through one: it is a page the portal reads, published the moment it is
 * written, costing nothing and recallable. A campaign that is texted AND left
 * on the board is still a message, because it cost money and cannot be
 * recalled, which is the distinction that matters when somebody is deciding
 * what they are about to do.
 *
 * The phone draws the same line in `Campaign.isNotice`. One rule, two
 * platforms — a notice that filed itself differently on the web and on a
 * phone would be two different objects to the same school.
 */
function isNotice(row: MailRow): boolean {
  return row.channels.length > 0 && row.channels.every((c) => c === 'notice');
}

/**
 * The five folders, each with its own lit tile.
 *
 * A column of five identical grey glyphs is texture, not a menu — the same
 * argument `nav-icon.tsx` makes for the module rail, and the same machinery:
 * the hue is identity, so Drafts is findable by colour before it is read. The
 * class strings are literal because Tailwind reads this file as text.
 */
const FOLDERS: {
  value: Folder;
  label: string;
  icon: AppIcon;
  hint: string;
  chip: string;
}[] = [
  {
    /**
     * FIRST, and deliberately.
     *
     * Every other folder here is about what the school sent. This one is the
     * only one about the person reading the screen, and it is the reason they
     * opened the page when they were told to "check Communication". A mailbox
     * that opens on the outbox is not a mailbox.
     */
    value: 'inbox',
    label: 'Inbox',
    icon: Inbox,
    hint: 'Notifications, emails and texts this system sent to you',
    chip: 'nav-chip [--nav-h:196]',
  },
  {
    value: 'all',
    label: 'All messages',
    icon: ListChecks,
    hint: 'Everything this school has composed',
    chip: 'nav-chip [--nav-h:336]',
  },
  {
    /**
     * The board, as a place of its own.
     *
     * It was only ever a value in the channel filter here, which made a notice
     * a kind of delivery — one more way of sending something. It is not. A
     * notice is a page the school PUT UP: it costs nothing, it reaches nobody
     * through a gateway, it is published rather than delivered, and it can be
     * taken down. A message leaves the building and cannot be recalled.
     *
     * The family portal has named them separately all along, and the phone now
     * carries two tiles for the same reason. This is the web's half of that,
     * so a school looking for "the notice we put up about the half day" has
     * somewhere to look rather than a filter to remember.
     */
    value: 'notices',
    label: 'Notices',
    icon: Megaphone,
    hint: 'On the board — put up, not sent to anybody',
    chip: 'nav-chip [--nav-h:96]',
  },
  {
    value: 'sent',
    label: 'Sent',
    icon: Send,
    hint: 'Dispatched to their audience',
    chip: 'nav-chip [--nav-h:152]',
  },
  {
    value: 'scheduled',
    label: 'Scheduled',
    icon: CalendarClock,
    hint: 'Given a date, not yet sent',
    chip: 'nav-chip [--nav-h:258]',
  },
  {
    value: 'drafts',
    label: 'Drafts',
    icon: FileEdit,
    hint: 'Composed but never dispatched',
    chip: 'nav-chip [--nav-h:232] [--nav-c:0.022]',
  },
  {
    value: 'alerts',
    label: 'Alerts',
    icon: Siren,
    hint: 'Sent automatically, not by a person',
    chip: 'nav-chip [--nav-h:38]',
  },
];

/**
 * The author filter's value for "nobody set this off" — a scheduled reminder,
 * an hourly alert — and the name those rows are listed under (0633).
 */
const SYSTEM_AUTHOR = '__system';
const SYSTEM_SENDER = 'Automatic (system)';

/**
 * What an automated message was for, in words a person would use.
 *
 * `message_log.purpose` is a dotted key meant for querying — 'fee.reminder' —
 * and putting it on screen makes a school read machine vocabulary. Unknown keys
 * fall through to a tidied version of themselves rather than to "Other", so a
 * purpose added later is legible before anybody remembers to update this list.
 */

/**
 * Status, as a pill the eye can sort by colour.
 *
 * The raw column is a lowercase machine word — 'sent', 'draft' — and printing
 * it verbatim made every row read the same weight. A draft that carries a date
 * is reported as "Scheduled" rather than "Draft", because that is the thing a
 * school needs to notice before the date passes.
 */
/** Log outcomes that mean the message never got to the person. */
const UNDELIVERED = new Set(['failed', 'skipped', 'bounced', 'undelivered']);

function statusPill(row: MailRow): {
  label: string;
  variant: 'success' | 'info' | 'secondary' | 'warning' | 'destructive';
} {
  // The inbox reads from the RECIPIENT's side, where "sent" is not the news —
  // whether they have looked at it is.
  if (row.status === 'unread') return { label: 'Unread', variant: 'info' };
  if (row.status === 'read') return { label: 'Read', variant: 'secondary' };
  if (row.kind === 'inbox' && row.status === 'sent') {
    return { label: 'Delivered to you', variant: 'success' };
  }
  if (row.status === 'sent') return { label: 'Sent', variant: 'success' };
  if (row.status === 'failed') return { label: 'Failed', variant: 'destructive' };
  if (row.status === 'draft') {
    return row.scheduledFor
      ? { label: 'Scheduled', variant: 'info' }
      : { label: 'Draft', variant: 'secondary' };
  }
  if (row.status === 'queued' || row.status === 'pending') {
    return { label: titleCase(row.status), variant: 'warning' };
  }
  return { label: titleCase(row.status), variant: 'secondary' };
}

/** Which rows a folder holds. Module level, so the folder counts and the list
 *  on screen can never disagree about what "drafts" means. */
function rowsIn(
  target: Folder,
  campaigns: MailRow[],
  alerts: MailRow[],
  inbox: MailRow[],
): MailRow[] {
  switch (target) {
    case 'inbox':
      return inbox;
    case 'alerts':
      return alerts;
    case 'notices':
      // Every state of a notice, not just the ones on the board. A school
      // asking "what notices have we got" means the drafted and the dated ones
      // too — the pill on each row already says which is which, and a folder
      // that hid the unsent ones would be the place somebody went to find a
      // draft they could not then find.
      return campaigns.filter(isNotice);
    case 'sent':
      // Messages only. The notice that went up this morning is in Notices, and
      // listing it here as well would report one act twice.
      return campaigns.filter((row) => row.status === 'sent' && !isNotice(row));
    case 'drafts':
      return campaigns.filter(
        (row) => row.status === 'draft' && !row.scheduledFor && !isNotice(row),
      );
    case 'scheduled':
      return campaigns.filter(
        (row) => row.status === 'draft' && row.scheduledFor && !isNotice(row),
      );
    default:
      return campaigns;
  }
}

/* -------------------------------------------------------------------------- */
/* The mailbox                                                                */
/* -------------------------------------------------------------------------- */

export function Mailbox({
  messages,
  alerts,
  alertsTotal,
  bell,
  addressed,
  senders,
  engagement,
  seesEveryone,
  viewerId,
  canEdit,
  canDeleteAny,
  sendingId,
  onEdit,
  onSend,
  onDelete,
}: {
  messages: CommunicationRow[];
  alerts: MessageLogRow[];
  /**
   * How many automatic messages the year holds. `alerts` is the newest of
   * them, so when this is larger the folder says so — a filter can only find
   * what it was handed.
   */
  alertsTotal: number;
  /** This person's own notification centre — where push and notice land. */
  bell: NotificationRow[];
  /** Messages sent to this person's own number or email address. */
  addressed: MessageLogRow[];
  /** profile id → display name, resolved by the page. */
  senders: Record<string, string>;
  /** Notice id → likes and views (0651). Only published notices appear. */
  engagement: FeedEngagement;
  /** Whether colleagues' campaigns are in `messages` at all. */
  seesEveryone: boolean;
  viewerId: string;
  canEdit: boolean;
  /**
   * Whether this person may delete a campaign somebody ELSE wrote.
   *
   * Administrators only. `created_by` is `on delete set null`, so a campaign
   * written by a colleague who has left has no author to delete it — without
   * the override those rows would be permanent.
   */
  canDeleteAny: boolean;
  sendingId: string | null;
  onEdit: (message: CommunicationRow) => void;
  onSend: (message: CommunicationRow) => void;
  onDelete: (message: CommunicationRow) => void;
}) {
  /**
   * Which folder is open, and who gets to say so.
   *
   * The default is the Inbox, for the reason the tile list gives. But a person
   * arriving from the composer has just pressed Send, and dropping them on the
   * Inbox showed them everything EXCEPT the message they came from — so the
   * composer hands the folder over in the query string (`?folder=sent`) and
   * this reads it. Clicking a tile afterwards is still plain state: folders
   * are not worth a history entry each.
   */
  const params = useSearchParams();
  const asked = params.get('folder');
  const requested = FOLDERS.some((entry) => entry.value === asked) ? (asked as Folder) : null;
  const [folder, setFolder] = useState<Folder>(requested ?? 'inbox');

  // The composer is a route away, so it normally arrives here on a fresh
  // mount and the initial state above is enough. The mailbox's OWN send is
  // not — it pushes the query onto the page it is already on, and a mounted
  // component would otherwise keep whichever folder it was already showing.
  // Adjusted during render rather than in an effect: React re-runs this pass
  // before painting, so nobody sees the old folder for a frame.
  const [honoured, setHonoured] = useState(requested);
  if (requested && requested !== honoured) {
    setHonoured(requested);
    setFolder(requested);
  }

  const [channel, setChannel] = useState('all');
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('all');
  const [author, setAuthor] = useState('all');
  const [module, setModule] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(15);
  const [historyOf, setHistoryOf] = useState<CommunicationRow | null>(null);
  const [clearing, setClearing] = useState(false);
  const [dismissing, setDismissing] = useState<MailRow | null>(null);
  const router = useRouter();

  const byId = useMemo(() => new Map(messages.map((message) => [message.id, message])), [messages]);

  /* ---- Campaigns and alerts, in one shape ------------------------------ */

  const campaignRows = useMemo<MailRow[]>(
    () =>
      messages.map((message) => ({
        id: message.id,
        subject: message.title,
        detail: message.body,
        tag: message.tag,
        sender: message.created_by ? (senders[message.created_by] ?? 'A colleague') : 'System',
        authorId: message.created_by,
        at: message.sent_at ?? message.created_at,
        // A campaign composed before 0143 has an empty `channels`; its single
        // `channel` is the truthful answer for it.
        channels: message.channels?.length ? message.channels : [message.channel],
        status: message.status,
        kind: 'campaign',
        source: 'campaign',
        scheduledFor: message.scheduled_for,
        delivered: message.delivered_count,
        failed: message.failed_count,
        hasNote: message.status === 'sent' && Boolean(message.error),
        reason: null,
        body: message.body,
        // A campaign has no single recipient — it has a delivery history, which
        // the detail window embeds instead.
        recipient: null,
        provider: null,
        providerRef: null,
        purpose: null,
      })),
    [messages, senders],
  );

  const alertRows = useMemo<MailRow[]>(
    () =>
      alerts.map((row) => ({
        id: row.id,
        subject: describePurpose(row.purpose),
        // The preview is already redacted in `lib/messaging` — anything that
        // looked like a passcode was replaced before the row was written.
        detail: row.preview ? `${row.recipient} · ${row.preview}` : row.recipient,
        tag: null,
        /*
         * WHO caused it, not which gateway carried it (0633).
         *
         * Nobody composed an alert, but somebody often set it off: the clerk who
         * sent a family its login, the office that collected a fee. That person
         * is `created_by`, and an administrator filters the folder by them.
         * A message the system sent on a schedule has nobody behind it and says
         * so. The gateway is still on the detail window, as "Carried by".
         */
        sender: row.created_by ? (senders[row.created_by] ?? 'A colleague') : SYSTEM_SENDER,
        authorId: row.created_by,
        at: row.created_at,
        channels: [row.channel],
        status: row.status,
        kind: 'alert',
        source: 'log',
        scheduledFor: null,
        delivered: null,
        failed: null,
        reason: row.error,
        body: row.preview,
        recipient: row.recipient,
        provider: row.provider,
        providerRef: row.provider_ref,
        purpose: row.purpose,
      })),
    [alerts, senders],
  );

  /**
   * The inbox: two sources, one shape.
   *
   * ── Why the bell and the message log are merged rather than tabbed ────────
   * Because the person reading has no idea which of them a given message came
   * through, and no reason to care. "The school told me the stock was low" is
   * one fact; whether it arrived as an in-app notification, an email or a text
   * is a property of it, shown as a chip, not a place to go looking.
   *
   * ── Why a `notice` is labelled `push` here ────────────────────────────────
   * Both land in the same notification centre — the dispatcher says so — and
   * the reader saw exactly one thing. Splitting the label would invent a
   * distinction the delivery does not have.
   */
  const inboxRows = useMemo<MailRow[]>(() => {
    /*
     * The receipt is carried into the list as well as the reading page.
     *
     * "Read" alone is a state; "Read 4 minutes ago" is the fact somebody
     * chasing an unanswered notice actually needs, and it costs nothing —
     * `read_at` is already on the row.
     */
    const fromBell: MailRow[] = bell.map((row) => ({
      id: row.id,
      subject: row.title,
      detail: row.body,
      tag: row.category,
      sender: row.category ? titleCase(row.category.replace(/_/g, ' ')) : 'The system',
      authorId: null,
      at: row.created_at,
      channels: ['push'],
      status: row.read_at ? 'read' : 'unread',
      kind: 'inbox',
      source: 'notification',
      scheduledFor: null,
      delivered: null,
      failed: null,
      reason: null,
      unread: !row.read_at,
      href: row.link,
      readAt: row.read_at,
      body: row.body,
      // The recipient is the person reading the screen. Said in words rather
      // than as their own address, which they would learn nothing from.
      recipient: 'You',
      provider: null,
      providerRef: null,
      purpose: row.category,
    }));

    /*
     * Only what REACHED this person. A text the gateway refused, or one never
     * attempted, did not arrive — it is not in their post, and the reason it
     * failed is the sender's record (under Sent, and on the campaign's
     * recipient list), not the recipient's news. The app does the same
     * (`Comms.inbox` in `comms_data.dart`).
     */
    const fromLog: MailRow[] = addressed
      .filter((row) => !UNDELIVERED.has(row.status))
      .map((row) => ({
        id: row.id,
        subject: describePurpose(row.purpose),
        detail: row.preview,
        tag: null,
        sender: row.provider ?? 'The system',
        authorId: null,
        at: row.created_at,
        channels: [row.channel],
        // A delivered email is not "unread" — nothing here knows whether it was
        // opened, and claiming otherwise would be the one lie a mailbox must not
        // tell. It carries the transport's own word instead.
        status: row.status,
        kind: 'inbox',
        source: 'log',
        scheduledFor: null,
        delivered: null,
        failed: null,
        reason: null,
        unread: false,
        href: null,
        body: row.preview,
        recipient: row.recipient,
        provider: row.provider,
        providerRef: row.provider_ref,
        purpose: row.purpose,
      }));

    return [...fromBell, ...fromLog].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  }, [bell, addressed]);

  const unread = useMemo(() => inboxRows.filter((row) => row.unread).length, [inboxRows]);

  /* ---- Filtering -------------------------------------------------------- */

  const inFolder = useMemo(
    () => rowsIn(folder, campaignRows, alertRows, inboxRows),
    [folder, campaignRows, alertRows, inboxRows],
  );

  // The count beside each folder. A mailbox whose folders do not say how much
  // is in them makes a school open all five to find the two drafts.
  const folderCounts = useMemo(
    () =>
      Object.fromEntries(
        FOLDERS.map((entry) => [
          entry.value,
          rowsIn(entry.value, campaignRows, alertRows, inboxRows).length,
        ]),
      ) as Record<Folder, number>,
    [campaignRows, alertRows, inboxRows],
  );

  const tags = useMemo(
    () => [...new Set(campaignRows.map((row) => row.tag).filter(Boolean))] as string[],
    [campaignRows],
  );

  /**
   * The colleagues who actually wrote something.
   *
   * Built from the rows on screen rather than from the staff list: offering
   * every name in the school when four of them have ever sent a message makes
   * the filter look broken, and picking one of the other forty returns
   * nothing with no explanation.
   */
  const authors = useMemo(() => {
    // From the folder on screen (0633): in Alerts these are the people whose
    // actions sent something, and in the others the people who composed.
    const seen = new Map<string, string>();
    let system = false;
    for (const row of inFolder) {
      if (row.authorId && !seen.has(row.authorId)) seen.set(row.authorId, row.sender);
      if (!row.authorId && row.kind === 'alert') system = true;
    }
    const people = [...seen.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) =>
        a.id === viewerId ? -1 : b.id === viewerId ? 1 : a.name.localeCompare(b.name),
      );
    // Messages nobody set off — the scheduled reminders and alerts — as an
    // entry of their own, so "what did the system send by itself" is one click.
    return system ? [...people, { id: SYSTEM_AUTHOR, name: SYSTEM_SENDER }] : people;
  }, [inFolder, viewerId]);

  /**
   * The modules the folder's messages came from (0633) — Fees, Attendance,
   * Logins & OTP — with how many each. Built from the rows like the author list,
   * for the same reason: a module with nothing in it is a filter that only ever
   * returns an empty list.
   */
  const modules = useMemo(() => {
    const seen = new Map<string, { key: string; label: string; count: number }>();
    for (const row of inFolder) {
      if (!row.purpose) continue;
      const found = purposeModule(row.purpose);
      const entry = seen.get(found.key) ?? { ...found, count: 0 };
      entry.count += 1;
      seen.set(found.key, entry);
    }
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [inFolder]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    // Dates are compared as calendar days, not instants: a school picking
    // "to: today" means the end of today, and comparing against midnight would
    // silently exclude everything sent since.
    const after = from ? new Date(`${from}T00:00:00`).getTime() : null;
    const before = to ? new Date(`${to}T23:59:59.999`).getTime() : null;

    return inFolder.filter((row) => {
      if (channel !== 'all' && !row.channels.includes(channel)) return false;
      if (tag !== 'all' && row.tag !== tag) return false;
      if (author === SYSTEM_AUTHOR) {
        if (row.authorId !== null) return false;
      } else if (author !== 'all' && row.authorId !== author) return false;
      if (module !== 'all' && (!row.purpose || purposeModule(row.purpose).key !== module)) {
        return false;
      }

      if (after || before) {
        const at = row.at ? new Date(row.at).getTime() : null;
        if (at === null) return false;
        if (after && at < after) return false;
        if (before && at > before) return false;
      }

      if (needle) {
        // The sender too, so a name typed into search finds what they set off.
        const haystack = `${row.subject} ${row.detail ?? ''} ${row.sender}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }

      return true;
    });
  }, [inFolder, channel, tag, author, module, query, from, to]);

  // A filter that empties the list must not strand the reader on page 4 of a
  // one-page result, so the window is clamped rather than the page reset from
  // an effect — the same reason the reach counts are derived in the composer.
  const pageCount = Math.max(1, Math.ceil(filtered.length / perPage));
  const current = Math.min(page, pageCount);
  const start = (current - 1) * perPage;
  const window = filtered.slice(start, start + perPage);

  const narrowed =
    channel !== 'all' ||
    tag !== 'all' ||
    author !== 'all' ||
    module !== 'all' ||
    query !== '' ||
    from !== '' ||
    to !== '';

  function reset(apply: () => void) {
    apply();
    setPage(1);
  }

  function clearFilters() {
    reset(() => {
      setChannel('all');
      setTag('all');
      setAuthor('all');
      setModule('all');
      setQuery('');
      setFrom('');
      setTo('');
    });
  }

  /* ---------------------------------------------------------------------- */

  return (
    <div className="grid min-w-0 items-start gap-3 2xl:grid-cols-[12rem_minmax(0,1fr)] 2xl:gap-4">
      <nav
        aria-label="Message folders"
        className="flex min-w-0 gap-1 overflow-x-auto rounded-xl border border-card-border bg-card p-2 shadow-xs 2xl:flex-col"
      >
        {FOLDERS.map((entry) => {
          const active = folder === entry.value;
          return (
            <button
              key={entry.value}
              type="button"
              title={entry.hint}
              aria-current={active ? 'page' : undefined}
              onClick={() =>
                reset(() => {
                  setFolder(entry.value);
                  // Filters that only mean something in Alerts do not follow
                  // the reader into a folder where they would empty the list.
                  setModule('all');
                  if (author === SYSTEM_AUTHOR) setAuthor('all');
                })
              }
              className={`flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
                active
                  ? 'bg-primary-subtle font-semibold text-primary-subtle-foreground'
                  : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground'
              }`}
            >
              <span
                className={`flex size-6 shrink-0 items-center justify-center rounded-md ${
                  active ? entry.chip : 'bg-muted text-muted-foreground'
                }`}
              >
                <entry.icon className="size-3.5" aria-hidden />
              </span>
              <span className="whitespace-nowrap">{entry.label}</span>
              <span
                className={`ml-auto rounded-full px-1.5 text-[0.6875rem] font-semibold tabular-nums ${
                  // Unread post is the one count on this strip that is a
                  // to-do rather than a total, so it is coloured like one
                  // even when the folder is not the open one.
                  entry.value === 'inbox' && unread > 0
                    ? 'bg-info text-info-foreground'
                    : active
                      ? 'bg-primary/15 text-primary-strong'
                      : 'bg-muted text-muted-foreground'
                }`}
              >
                {entry.value === 'inbox' && unread > 0 ? unread : folderCounts[entry.value]}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="panel min-w-0 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface/40 p-3 sm:p-4">
          <div className="relative basis-full sm:min-w-48 sm:flex-1">
            <Search
              className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="mail-search"
              value={query}
              onChange={(event) => reset(() => setQuery(event.target.value))}
              placeholder="Search subject or message…"
              aria-label="Search messages"
              className="h-9 pl-8 text-sm"
            />
          </div>

          <Select value={channel} onValueChange={(value) => reset(() => setChannel(value))}>
            <SelectTrigger className="h-9 w-[10.5rem] text-sm" aria-label="Channel">
              <SelectValue>
                {channel === 'all'
                  ? 'All channels'
                  : (channelMeta(channel)?.label ?? 'All channels')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All channels</SelectItem>
              {/* Offered channels only. A message sent by SMS or WhatsApp
                  before they were withdrawn still shows its badge. */}
              {CHANNEL_META.filter((entry) => isOfferedChannel(entry.value)).map((entry) => (
                <SelectItem key={entry.value} value={entry.value}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Shown to anyone entitled to read colleagues' work, even when only
              one person has written anything yet. A filter that appears and
              vanishes as the data changes is harder to trust than one that is
              occasionally a no-op. Hidden entirely from somebody who can only
              see their own — they would be picking themselves out of a list
              of one. */}
          {seesEveryone && authors.length > 0 && (
            <Select value={author} onValueChange={(value) => reset(() => setAuthor(value))}>
              <SelectTrigger
                className="h-9 w-[11rem] text-sm"
                aria-label={folder === 'alerts' ? 'Sent by' : 'Composed by'}
              >
                <SelectValue>
                  {author === 'all'
                    ? folder === 'alerts'
                      ? 'Sent by anyone'
                      : 'Anyone'
                    : author === viewerId
                      ? 'Me'
                      : (authors.find((entry) => entry.id === author)?.name ?? 'Anyone')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {folder === 'alerts' ? 'Sent by anyone' : 'Composed by anyone'}
                </SelectItem>
                {authors.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {entry.id === viewerId ? `${entry.name} (me)` : entry.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {/* Which part of the school a message came from (0633). Only where
              rows carry a purpose — Alerts and the Inbox; a campaign is a
              campaign whichever module it was about. */}
          {(folder === 'alerts' || folder === 'inbox') && modules.length > 0 && (
            <Select value={module} onValueChange={(value) => reset(() => setModule(value))}>
              <SelectTrigger className="h-9 w-[11rem] text-sm" aria-label="Module">
                <SelectValue>
                  {module === 'all'
                    ? 'All modules'
                    : (modules.find((entry) => entry.key === module)?.label ?? 'All modules')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All modules</SelectItem>
                {modules.map((entry) => (
                  <SelectItem key={entry.key} value={entry.key}>
                    {entry.label} ({entry.count})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Select value={tag} onValueChange={(value) => reset(() => setTag(value))}>
            <SelectTrigger className="h-9 w-[9.5rem] text-sm" aria-label="Tag">
              <SelectValue>{tag === 'all' ? 'All tags' : tag}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All tags</SelectItem>
              {tags.length === 0 && (
                <p className="p-2 text-sm text-muted-foreground">Nothing tagged yet.</p>
              )}
              {tags.map((entry) => (
                <SelectItem key={entry} value={entry}>
                  {entry}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Dates are the least-used filter and the widest, so they wait
              behind a button that says when they are doing something. */}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className={`h-9 ${from || to ? 'border-primary/40 bg-primary-subtle' : ''}`}
              >
                <CalendarClock className="size-3.5" aria-hidden />
                {from || to
                  ? `${from ? formatDate(from) : 'Any'} – ${to ? formatDate(to) : 'Any'}`
                  : 'Any date'}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-3 p-3">
              <div className="space-y-1.5">
                <Label className="eyebrow" htmlFor="mail-from">
                  From
                </Label>
                <Input
                  id="mail-from"
                  type="date"
                  value={from}
                  max={to || undefined}
                  onChange={(event) => reset(() => setFrom(event.target.value))}
                  className="h-9 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="eyebrow" htmlFor="mail-to">
                  To
                </Label>
                <Input
                  id="mail-to"
                  type="date"
                  value={to}
                  min={from || undefined}
                  onChange={(event) => reset(() => setTo(event.target.value))}
                  className="h-9 text-sm"
                />
              </div>
              {(from || to) && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  onClick={() =>
                    reset(() => {
                      setFrom('');
                      setTo('');
                    })
                  }
                >
                  Clear dates
                </Button>
              )}
            </PopoverContent>
          </Popover>

          {narrowed && (
            <Button variant="ghost" size="sm" className="h-9" onClick={clearFilters}>
              <FilterX className="size-3.5" aria-hidden />
              Clear
            </Button>
          )}

          {/* Only where it means something. In the outbox folders there is
              nothing to have read. */}
          {folder === 'inbox' && unread > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              disabled={clearing}
              onClick={() => {
                setClearing(true);
                void markRead().then(() => {
                  setClearing(false);
                  router.refresh();
                });
              }}
            >
              {clearing ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <MailOpen className="size-3.5" aria-hidden />
              )}
              Mark all read
            </Button>
          )}

          <span className="ml-auto text-xs text-muted-foreground tabular-nums">
            <span className="font-semibold text-foreground">{filtered.length}</span>
            {narrowed ? ` of ${inFolder.length}` : ''} shown
            {!seesEveryone && <span className="ml-1 normal-case">· yours only</span>}
          </span>
        </div>

        {/* Said, not implied: the filters above work on what was loaded. */}
        {folder === 'alerts' && alertsTotal > alerts.length && (
          <p className="border-b border-border bg-warning-subtle/60 px-4 py-2 text-xs text-muted-foreground">
            Showing the newest {alerts.length.toLocaleString('en-IN')} of{' '}
            {alertsTotal.toLocaleString('en-IN')} automatic messages this academic year. The filters
            search these. For older ones, open Reports → Delivery Log and pick the dates.
          </p>
        )}

        {/* ── The list ─────────────────────────────────────────────────── */}
        {filtered.length === 0 ? (
          <EmptyState
            className="rounded-none border-0 bg-transparent"
            icon={Inbox}
            title={narrowed ? 'Nothing matches' : 'Nothing here yet'}
            description={
              narrowed
                ? 'No message in this folder matches the search, channel, tag or dates on screen.'
                : (FOLDERS.find((f) => f.value === folder)?.hint ?? 'No messages yet.')
            }
            action={
              narrowed ? (
                <Button size="sm" variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : canEdit && folder !== 'alerts' && folder !== 'inbox' ? (
                <Button size="sm" asChild>
                  <Link href="/communication/compose">
                    <Pencil className="size-4" aria-hidden />
                    Write the first one
                  </Link>
                </Button>
              ) : undefined
            }
          />
        ) : folder === 'notices' ? (
          /* The board reads as a feed, not a table: posts, newest first, with
             likes and views, and same-day edit / delete on one's own. The
             search, tag and date filters above still decide what is in it. */
          <NoticeFeed
            notices={(() => {
              const ids = new Set(filtered.map((row) => row.id));
              return messages.filter((message) => ids.has(message.id));
            })()}
            senders={senders}
            viewerId={viewerId}
            seesEveryone={seesEveryone}
            canEdit={canEdit}
            canDeleteAny={canDeleteAny}
            engagement={engagement}
            sendingId={sendingId}
            onEditDraft={onEdit}
            onSend={onSend}
            onDelete={onDelete}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="bg-muted/70 text-xs text-muted-foreground uppercase">
                  <tr className="border-b border-border">
                    <th className="px-4 py-2.5 font-semibold">Message</th>
                    <th className="hidden px-4 py-2.5 font-semibold md:table-cell">Delivery</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="hidden px-4 py-2.5 font-semibold lg:table-cell">Sent by</th>
                    <th className="px-4 py-2.5 font-semibold">When</th>
                    {/* No actions column in the Inbox at all — not even an
                        empty one. Leaving it there put a column of em dashes
                        down the right of every row, which reads as something
                        missing rather than as nothing to do. */}
                    {(canEdit || folder === 'inbox') && (
                      <th className="w-px px-4 py-2.5 text-right font-semibold">
                        <span className="sr-only">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>

                <tbody className="divide-y divide-border/60">
                  {window.map((row) => {
                    const message = row.kind === 'campaign' ? byId.get(row.id) : undefined;
                    const isDraft = message?.status === 'draft';
                    const pill = statusPill(row);

                    return (
                      <tr
                        key={`${row.kind}-${row.id}`}
                        /**
                         * The WHOLE row opens the message, not just the subject.
                         *
                         * A mail client has trained everybody that a row is one
                         * target: people click the preview line, the date, the
                         * empty space beside the sender. With only the six words
                         * of the subject live, most clicks landed on nothing —
                         * which reads as a screen that does not work rather than
                         * as a small hit area.
                         *
                         * The subject stays a real link underneath this, so
                         * middle-click, ⌘-click and "open in new tab" keep
                         * working; a row handler alone would quietly break all
                         * three.
                         */
                        onClick={() =>
                          router.push(`/communication/message/${row.source}/${row.id}`)
                        }
                        className="cursor-pointer align-top transition-colors hover:bg-accent/25 focus-within:bg-accent/25"
                      >
                        <td className="max-w-sm px-4 py-3">
                          <div className="flex items-start gap-2">
                            <span className="min-w-0 flex-1">
                              {/* An unread notice is heavier, and links to the
                                  thing it is about — the point of being told
                                  is to go and look. */}
                              {/*
                                The subject opens the message on its own page.
                                A link and not a button, deliberately: a message
                                is quoted in a phone call, forwarded to a
                                colleague and opened again three months later,
                                and all three want an address. Middle-click,
                                "open in new tab" and the browser's own back
                                button all work because this is a link and a
                                dialog is not.
                              */}
                              <Link
                                href={`/communication/message/${row.source}/${row.id}`}
                                className={`block max-w-full truncate text-foreground hover:underline ${
                                  row.unread ? 'font-bold' : 'font-medium'
                                }`}
                              >
                                {row.subject}
                              </Link>
                              {row.detail && (
                                <span className="mt-0.5 line-clamp-1 block text-xs text-muted-foreground">
                                  {row.detail}
                                </span>
                              )}
                              <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <ChannelChips channels={row.channels} />
                                {row.tag && (
                                  <Badge variant="secondary" className="gap-1">
                                    <Tag className="size-3" aria-hidden />
                                    {row.tag}
                                  </Badge>
                                )}
                              </span>
                            </span>
                          </div>
                        </td>

                        {/* The question a school actually asks of a sent
                            message. A counter alone reads as trivia; against
                            the number attempted it reads as an outcome. */}
                        <td
                          className="hidden px-4 py-3 md:table-cell"
                          // The bar hides a button that opens the delivery
                          // history; without this it would navigate as well.
                          onClick={(event) => event.stopPropagation()}
                        >
                          <DeliveryCell
                            delivered={row.delivered}
                            failed={row.failed}
                            hasNote={row.hasNote}
                            status={row.status}
                            onInspect={message ? () => setHistoryOf(message) : undefined}
                          />
                        </td>

                        <td className="px-4 py-3">
                          <Badge variant={pill.variant}>{pill.label}</Badge>
                          {/* The receipt, with its time. "Read" on its own is a
                              state; "Read 4 minutes ago" is what somebody
                              chasing an unanswered notice needs, and `read_at`
                              is already on the row. */}
                          {row.readAt && (
                            <p className="mt-1 text-[11px] whitespace-nowrap text-muted-foreground">
                              {/* `formatRelative` is the app's own "4 minutes
                                  ago", already used everywhere a timestamp is
                                  softened — a second implementation here would
                                  be a second wording of the same fact. */}
                              {formatRelative(row.readAt)}
                            </p>
                          )}
                          {/* Why it did not arrive, sorted into the answer a
                              clerk can act on. "Bounced" and "network error"
                              are the same red in a log and demand opposite
                              responses; the provider's verbatim text stays on
                              the tooltip and in full on the message's own
                              page. */}
                          {(() => {
                            const failure = classifyFailure(row.status, row.reason);
                            if (!failure) return null;
                            return (
                              <p
                                title={row.reason ? describeReason(row.reason) : failure.hint}
                                className={`mt-1 line-clamp-2 max-w-[14rem] text-xs ${
                                  failure.tone === 'destructive'
                                    ? 'text-destructive'
                                    : failure.tone === 'warning'
                                      ? 'text-warning-strong'
                                      : 'text-muted-foreground'
                                }`}
                              >
                                {failure.label}
                              </p>
                            );
                          })()}
                        </td>

                        <td className="hidden px-4 py-3 lg:table-cell">
                          <span className="inline-flex items-center gap-2 whitespace-nowrap">
                            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground">
                              {row.sender.slice(0, 1).toUpperCase()}
                            </span>
                            <span className="truncate text-muted-foreground">{row.sender}</span>
                          </span>
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          {row.at ? (
                            <span className="flex flex-col leading-tight">
                              <span className="text-foreground tabular-nums">
                                {formatDate(row.at)}
                              </span>
                              <span className="text-xs text-muted-foreground tabular-nums">
                                {formatDateTime(row.at).split(', ').slice(1).join(', ')}
                              </span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                          {row.scheduledFor && (
                            <span className="mt-1 flex items-center gap-1 text-xs text-info-strong">
                              <CalendarClock className="size-3" aria-hidden />
                              {formatDateTime(row.scheduledFor)}
                            </span>
                          )}
                        </td>

                        {(canEdit || folder === 'inbox') && (
                          <td
                            className="px-4 py-3 text-right whitespace-nowrap"
                            // Send, edit, delete and the history are their own
                            // acts. Without this each would also navigate to the
                            // message underneath.
                            onClick={(event) => event.stopPropagation()}
                          >
                            {/* An alert is a historical fact — there is nothing
                                to edit and nothing to resend, and a
                                `message_log` row must never be clearable: it is
                                the school's evidence that a message went out,
                                and a record somebody can delete answers "was I
                                told" differently depending on who is asking.

                                A NOTIFICATION is not that record, and this is
                                the distinction the whole column turns on. The
                                log row behind it is untouched by anything here:
                                whatever the school sent still says it was sent,
                                to whom, and when. What this bin clears is one
                                person's copy of a note addressed to them — the
                                same thing the bell's own dismiss has always
                                done — and an inbox nobody can tidy is an inbox
                                nobody reads. It carries no `canEdit`, either:
                                it is their post, not the school's. */}
                            {/* A notification is the reader's own copy of a
                                note addressed to them; the delivery log keeps
                                the school's record of the same event whatever
                                happens here, which is why this bin is safe and
                                an alert row's would not be. No `canEdit`: it is
                                their post, not the school's. */}
                            {/* A notification is the reader's own copy of a
                                note addressed to them. The delivery log keeps
                                the school's record of the same event whatever
                                happens here — which is why this bin is safe and
                                an alert row's would not be. No `canEdit`: it is
                                their post, not the school's. */}
                            {row.source === 'notification' ? (
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                onClick={() => setDismissing(row)}
                                aria-label={`Remove ${row.subject} from your inbox`}
                                title="Remove from your inbox"
                                className="hover:text-destructive"
                              >
                                <Trash2 className="size-4" aria-hidden />
                              </Button>
                            ) : message ? (
                              <span className="inline-flex items-center gap-1">
                                {isDraft && (
                                  <>
                                    <Button
                                      size="sm"
                                      onClick={() => onSend(message)}
                                      disabled={sendingId === message.id}
                                    >
                                      {sendingId === message.id ? (
                                        <Loader2 className="size-4 animate-spin" aria-hidden />
                                      ) : (
                                        <Send className="size-4" aria-hidden />
                                      )}
                                      Send
                                    </Button>
                                    <Button
                                      size="icon-sm"
                                      variant="ghost"
                                      onClick={() => onEdit(message)}
                                      aria-label={`Edit ${message.title}`}
                                      title="Edit this draft"
                                    >
                                      <Pencil className="size-4" aria-hidden />
                                    </Button>
                                  </>
                                )}
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  onClick={() => setHistoryOf(message)}
                                  aria-label={`Delivery history for ${message.title}`}
                                  title="Who it reached"
                                >
                                  <ListChecks className="size-4" aria-hidden />
                                </Button>
                                {/* Offered on your OWN message only. A campaign
                                    goes out under a named colleague's name, and
                                    the list already hides other people's from
                                    everybody but admins and approvers — so a
                                    Delete beside a colleague's was a button for
                                    a message you were not meant to be reading. */}
                                {(canDeleteAny || message.created_by === viewerId) && (
                                  <Button
                                    size="icon-sm"
                                    variant="ghost"
                                    onClick={() => onDelete(message)}
                                    aria-label={`Delete ${message.title}`}
                                    title="Delete"
                                    className="hover:text-destructive"
                                  >
                                    <Trash2 className="size-4" aria-hidden />
                                  </Button>
                                )}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* ── Pagination ───────────────────────────────────────────── */}
            <div className="flex flex-wrap items-center justify-end gap-4 border-t border-border bg-surface/50 px-4 py-2.5 text-sm">
              <span className="flex items-center gap-2 text-muted-foreground">
                Rows
                <Select
                  value={String(perPage)}
                  onValueChange={(value) => reset(() => setPerPage(Number(value)))}
                >
                  <SelectTrigger className="h-8 w-[4.5rem] text-sm" aria-label="Rows per page">
                    <SelectValue>{perPage}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {[15, 25, 50, 100].map((size) => (
                      <SelectItem key={size} value={String(size)}>
                        {size}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </span>
              <span className="text-muted-foreground tabular-nums">
                {start + 1}–{Math.min(start + perPage, filtered.length)} of {filtered.length}
              </span>
              <span className="flex gap-1">
                <Button
                  size="icon-sm"
                  variant="outline"
                  disabled={current <= 1}
                  onClick={() => setPage(current - 1)}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="size-4" aria-hidden />
                </Button>
                <Button
                  size="icon-sm"
                  variant="outline"
                  disabled={current >= pageCount}
                  onClick={() => setPage(current + 1)}
                  aria-label="Next page"
                >
                  <ChevronRight className="size-4" aria-hidden />
                </Button>
              </span>
            </div>
          </>
        )}
      </div>

      <Dialog open={historyOf !== null} onOpenChange={(next) => !next && setHistoryOf(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{historyOf?.title ?? 'Delivery history'}</DialogTitle>
            <DialogDescription>
              Who has this message, and how it reached them.
            </DialogDescription>
          </DialogHeader>
          {/* Keyed on the id so switching rows refetches rather than showing
              the previous campaign's history under a new title. */}
          {historyOf && <DeliveryHistoryView key={historyOf.id} communicationId={historyOf.id} />}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={dismissing !== null}
        onOpenChange={(next) => !next && setDismissing(null)}
        title="Remove this from your inbox?"
        description="It is removed from your notification centre only. The delivery log keeps the school's own record of what was sent, and your colleagues keep their copy."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (dismissing) {
            toastResult(await dismissNotification(dismissing.id), 'Removed from your inbox.');
            router.refresh();
          }
          setDismissing(null);
        }}
      />
    </div>
  );
}

/**
 * What a send achieved, as a figure with a bar under it.
 *
 * `delivered_count` on its own is trivia — 389 of what? Against the number of
 * attempts it becomes an outcome, and the failures get their own colour rather
 * than being the invisible remainder of a subtraction nobody performs.
 */
function DeliveryCell({
  delivered,
  failed,
  hasNote,
  status,
  onInspect,
}: {
  delivered: number | null;
  failed: number | null;
  hasNote?: boolean;
  status: string;
  /** Opens the per-recipient history, where the reasons actually are. */
  onInspect?: () => void;
}) {
  if (delivered === null) return <span className="text-muted-foreground">—</span>;

  const attempted = delivered + (failed ?? 0);
  if (attempted === 0) {
    /*
     * Zero attempts means two different things and the row must not say the
     * wrong one. A draft has not gone out yet; a campaign marked SENT that
     * reached nobody is a finished send whose audience resolved to an empty
     * list — usually a group with no phone numbers on file — and reporting
     * that as "not sent yet" tells a school to wait for something that has
     * already happened.
     */
    return (
      <span className="text-xs text-muted-foreground">
        {status === 'sent' ? 'Reached nobody' : 'Not sent yet'}
      </span>
    );
  }

  const share = Math.round((delivered / attempted) * 100);

  return (
    <div className="w-32">
      <p className="flex items-baseline gap-1.5 text-sm">
        <span className="font-semibold tabular-nums">{delivered}</span>
        <span className="text-xs text-muted-foreground tabular-nums">of {attempted}</span>
      </p>
      <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span className="block h-full bg-success" style={{ width: `${share}%` }} />
        {(failed ?? 0) > 0 && (
          <span className="block h-full bg-destructive/70" style={{ width: `${100 - share}%` }} />
        )}
      </div>
      {(failed ?? 0) > 0 &&
        (onInspect ? (
          <button
            type="button"
            onClick={onInspect}
            className="mt-0.5 text-xs text-destructive underline-offset-4 tabular-nums hover:underline"
            title="See why each one was not reached"
          >
            {failed} not reached — see why
          </button>
        ) : (
          <p className="mt-0.5 text-xs text-destructive tabular-nums">{failed} not reached</p>
        ))}
      {!failed && hasNote && onInspect && (
        <button
          type="button"
          onClick={onInspect}
          className="mt-0.5 text-xs text-muted-foreground underline-offset-4 hover:underline"
        >
          See how it went out
        </button>
      )}
    </div>
  );
}

/**
 * How a message went out, as icons.
 *
 * Four spelled-out channel names on a row pushed the subject into two lines and
 * left nothing to scan; the icons are the same information at a glance, with
 * the word kept on the tooltip for anyone who needs it.
 */
function ChannelChips({ channels }: { channels: string[] }) {
  return (
    <>
      {channels.map((entry) => {
        const meta = channelMeta(entry);
        const Icon = meta?.icon ?? MessageSquare;
        return (
          <span
            key={entry}
            title={meta?.label ?? entry}
            className={`flex size-6 items-center justify-center rounded-md ${
              meta?.chip ?? 'border border-border bg-surface text-surface-foreground'
            }`}
          >
            <Icon className="size-3.5" aria-hidden />
            <span className="sr-only">{meta?.label ?? entry}</span>
          </span>
        );
      })}
    </>
  );
}
