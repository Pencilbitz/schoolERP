import 'server-only';

import { describePurpose, describeReason } from '@/features/communication/purpose';
import { SECRET_PURPOSES } from '@/lib/messaging/secret-purposes';
import { createClient } from '@/lib/supabase/server';
import type { NotificationRow } from '@/types/database';

/**
 * Everything the school has sent one family, in one list.
 *
 * ── Why the portal needed this at all ──────────────────────────────────────
 * Both halves of it were already written down and neither was readable by the
 * family. `message_log` (0051) is one row per attempt — channel, purpose, a
 * redacted first line, and what the gateway did with it — and it is a STAFF
 * grant, filed under `communication`. `notifications` (0012) is the in-app
 * bell, which a parent can read but only through a popover that holds twenty
 * items and no history.
 *
 * So a school sent a fee reminder, the SMS gateway refused it, and the only two
 * parties who knew were the office and the log. The family was assumed to have
 * been told. This is the screen where they can check.
 *
 * ── Two sources, one shape, and why they are not one query ────────────────
 * A bell item and a text message are different rows in different tables and a
 * parent does not care: both are "something the school sent me", and the
 * question asked of both is the same one — what was it, when, and did it reach
 * me. So they are mapped to `PortalMessage` here rather than rendered by two
 * components that drift apart, exactly as the staff mailbox folds campaigns and
 * alerts into one `MailRow`.
 *
 * They stay two READS because they are authorised differently. `notifications`
 * is RLS-scoped to `user_id = auth.uid()` and needs nothing but a client; the
 * log needs `my_message_history()` (0568), a definer function, because "is this
 * row mine" is a question about a set of address spellings rather than a column.
 * Folding them into one RPC would put the family's bell behind a definer
 * function for no gain.
 */

export type PortalMessageChannel = 'app' | 'sms' | 'email' | 'whatsapp';

/** `message_log` or the in-app bell — the two tables this page folds together. */
export type PortalMessageSource = 'log' | 'app';

/**
 * What became of one message, in the four states a family can act on.
 *
 * Deliberately not `message_log.status` verbatim. `sent` means "the provider
 * accepted it", which is not "it arrived", and a screen that printed the column
 * would be making a promise the data cannot keep — so the labels say what is
 * actually known and the panel footer says the rest out loud.
 *
 * `received` is the bell's own state: an in-app notification is not dispatched
 * anywhere, it is simply there, so it has no delivery to succeed or fail at.
 */
export type PortalMessageState = 'received' | 'accepted' | 'failed' | 'not_sent';

export interface PortalMessage {
  /** The row's own id in its own table. Unique only WITHIN a source. */
  id: string;
  /**
   * Which table it came out of, and half of its address.
   *
   * The list navigates to `/parent/messages/<source>/<id>` rather than opening
   * a dialog, for the reason the staff reader settles the same way: a message
   * is a thing a family comes back to — quoted on the phone to the office,
   * bookmarked, opened again in March — and a dialog has no address to come
   * back to. `source` is in the path because a log row and a bell item are
   * different tables that can share a uuid shape, and guessing which one by
   * trying both would make every miss cost two reads.
   */
  source: PortalMessageSource;
  channel: PortalMessageChannel;
  /** The heading — a campaign's title, a bell item's title, or the purpose said plainly. */
  title: string;
  /** The message as it was sent. Null where only a redacted line was kept. */
  body: string | null;
  state: PortalMessageState;
  /** Why it did not go, in a sentence. Null unless something went wrong. */
  reason: string | null;
  at: string;
  /** The child the message was about, where it named one. */
  about: string | null;
  /** The number or mailbox it went to. Null for the app, which has no address. */
  to: string | null;
  /** Bell items only: still unread. */
  unread: boolean;
  /**
   * What the office filed the campaign under — "Fee reminder", "PTM" (0589).
   * Null for an automatic alert, which nobody filed, and for every campaign
   * sent before the composer grew its tag chips.
   */
  tag: string | null;
  /** Who composed the campaign (0590). Null for an automatic alert. */
  sender: string | null;
  /**
   * How many identical attempts this row stands for. See `collapse` below —
   * 1 for everything that happened once, which is almost everything.
   */
  attempts: number;
}

export interface MessageHistory {
  items: PortalMessage[];
  /** True when the log came back at the cap, so the list is a recent window. */
  truncated: boolean;
}

/** The most the page asks for. The RPC caps at 500 regardless. */
const LIMIT = 300;

/**
 * Credential messages, named rather than pattern-matched.
 *
 * These rows are worth keeping: "your portal password was reset on the 14th"
 * is a thing a family should be able to see, and it is the row that matters
 * most if they did not do it. What they must not get is the WORDING.
 *
 * ── What this comment used to claim, and why it was wrong ──────────────────
 * It said a passcode is never in the log, `preview` being redacted for exactly
 * that reason, and that the suppression here was therefore only a matter of
 * register — a redacted line not being a message. The premise was false.
 * `redact()` in `lib/messaging/send.ts` masks a run of eight or more CAPITALS
 * and digits; `generatePassword()` in `features/parents/actions.ts` mints four
 * lowercase letters and four digits (`mkqr4783`), which that pattern cannot
 * match, and the credential sender did not pass `secret: true` — it does now,
 * and `send.ts` suppresses the preview for these purposes at write time as
 * well. So "Dear Parent, your school portal login for DEMO is 9840022317 and
 * password is mkqr4783" went into `message_log.preview` in full for as long as
 * neither existed, and every row written in that time still carries a working
 * password today.
 *
 * Which is what makes this set load-bearing rather than belt-and-braces: the
 * write-side fixes protect the rows written from now on, and this one is all
 * that stands between the rows ALREADY in the table and the family's screen.
 * It must not be narrowed.
 *
 * ── One list, not two ─────────────────────────────────────────────────────
 * This used to be a hand-maintained copy of `SECRET_PURPOSES` in
 * `lib/messaging/send.ts` under a comment asking the next person to keep the
 * two in step. They are the same nine strings and they answer the same
 * question, so they are the same constant now
 * (`lib/messaging/secret-purposes.ts`) — a purpose added to the sender and not
 * to the reader is a password back on a family's screen, and a convention is
 * not what should be standing between those two outcomes.
 *
 * The NAME stays `CREDENTIAL_PURPOSES`, because it is what the phone's mirror
 * of this rule points at.
 */
export const CREDENTIAL_PURPOSES = SECRET_PURPOSES;

/**
 * The stored line, or nothing — the one place this product decides whether a
 * family may read the WORDING of a message the school sent them.
 *
 * ── Why this is an exported function and not a condition in the mapper ─────
 * Because it has three readers and only two of them are in this file. The
 * timeline and the detail page both come through `loadMessageHistory`, so they
 * are covered by construction; the phone's Messages screen reads the same
 * `preview` column over the same RPC, printed it verbatim, and put a "Copy the
 * message" button under it. A rule nested inside a `.map()` is not something
 * another surface can mirror or be checked against. This one is named, so it
 * can be.
 *
 * `purpose` is the log's own column. A bell row has none, so its `category` is
 * passed instead: `notifyUsers` takes that as free text, and nothing stops a
 * future caller filing an in-app item under a credential name.
 */
export function familyVisibleBody(purpose: string | null, stored: string | null): string | null {
  const text = stored?.trim();
  if (!text) return null;
  if (purpose && CREDENTIAL_PURPOSES.has(purpose)) return null;
  return text;
}

/**
 * Why a message did not go, said to the FAMILY.
 *
 * `describeReason` exists for this and is the wrong vocabulary here, because
 * its audience is the office. Both of the sentences it produces most often on
 * this database end in an instruction a parent cannot act on —
 *
 *   "SMS is not switched on — set it up under Settings → Integrations."
 *
 * — which on a portal page is worse than saying nothing: it hands a family a
 * door they have no key to and implies the failure was theirs to fix. A parent
 * needs one of two answers, "the school has not set this up" or "the network
 * refused it", and in both cases the next move is to tell the office.
 *
 * The unknown ones still fall through to `describeReason`, which tidies rather
 * than replaces — an unrecognised provider error is the one most worth reading
 * verbatim, and it is a message about this family's own post. What is stripped
 * from it is only the trailing staff instruction, by the same argument as
 * above.
 */
function familyReason(error: string): string | null {
  const raw = error.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (/not switched on|not configured|no provider|disabled/.test(lower)) {
    return 'Your school has not switched this channel on yet.';
  }
  if (/template/.test(lower)) {
    return 'The mobile network refused this message. Your school has been told.';
  }
  if (/not verified|identities failed|sandbox/.test(lower)) {
    return "The school's mail service could not deliver to this address.";
  }
  if (/no[_ ]?(phone|number)/.test(lower)) {
    return 'The school has no phone number on file for you.';
  }
  if (/no[_ ]?email/.test(lower)) {
    return 'The school has no email address on file for you.';
  }
  if (/no[_ ]?device|no app/.test(lower)) {
    return 'No device of yours has notifications switched on.';
  }
  if (/dnd|do not disturb/.test(lower)) {
    return 'Your number is on the Do Not Disturb list, so texts cannot be sent to it.';
  }
  if (/quota/.test(lower)) {
    return "The school's message allowance for the month was used up.";
  }
  if (/invalid.*(phone|number)|unreachable/.test(lower)) {
    return 'The number the school has on file could not be dialled.';
  }
  if (/invalid.*(email|address)/.test(lower)) {
    return 'The email address the school has on file is not a valid one.';
  }

  // Unrecognised: keep it, minus any "set it up under …" the sender appended.
  return (
    describeReason(raw)
      .replace(/\s*—\s*set it up under[^.]*\.?$/i, '')
      .trim() || null
  );
}

/**
 * Collapse a run of identical attempts into one row that says how many.
 *
 * Not cosmetic, and not a lie by omission. A scheduled sweep that runs every
 * minute against a gateway that is refusing the template writes one row per
 * minute: on this database one family has four byte-identical "₹1,950.00 is
 * due" refusals inside fifteen minutes. Printed as four rows that is a page a
 * parent cannot read; printed as one row reading "4 attempts" it is the same
 * fact, legible.
 *
 * The key includes the STATUS and the day, so a failure and a later success are
 * never folded together — which is the one pair of rows this collapse would be
 * wrong to hide, because it is the pair that answers "did it eventually get
 * through".
 */
function collapse(items: PortalMessage[]): PortalMessage[] {
  const out: PortalMessage[] = [];
  const seen = new Map<string, PortalMessage>();

  for (const item of items) {
    const key = [
      item.source,
      item.channel,
      item.state,
      item.title,
      item.body ?? '',
      item.reason ?? '',
      item.at.slice(0, 10),
    ].join('|');

    const first = seen.get(key);
    if (first) {
      first.attempts += 1;
      continue;
    }
    // The newest of a run is the one kept, because the list is newest-first and
    // "last tried at" is the more useful of the two timestamps.
    seen.set(key, item);
    out.push(item);
  }

  return out;
}

/** `sent` is what a provider ACCEPTED. The wording keeps that distinction. */
function stateOf(status: string): PortalMessageState {
  if (status === 'sent') return 'accepted';
  if (status === 'failed') return 'failed';
  return 'not_sent';
}

/**
 * What the school sent this family, newest first.
 *
 * Both reads are already scoped to the caller — the RPC by `auth.uid()` and
 * `current_school_id()`, the bell by its own RLS policy — so this takes no
 * arguments. A failure on either side degrades to an empty half rather than an
 * error page: a family whose bell is unreadable should still see their texts.
 */
export async function loadMessageHistory(): Promise<MessageHistory> {
  const supabase = await createClient();

  const [log, bell] = await Promise.all([
    supabase.rpc('my_message_history', { p_limit: LIMIT }),
    supabase
      .from('notifications')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(LIMIT),
  ]);

  if (log.error) console.error('my_message_history failed', log.error.message);
  if (bell.error) console.error('portal notifications read failed', bell.error.message);

  const rows = log.data ?? [];

  const fromLog: PortalMessage[] = rows.map((row) => {
    return {
      id: row.id,
      source: 'log',
      // A push is the app, whatever the transport called itself. A family has
      // one idea of "the app" and it should not be split across two tabs.
      channel: row.channel === 'push' ? 'app' : row.channel,
      /*
        The campaign's own title where there was one, because a circular's first
        line is not its subject. For an alert the purpose IS the subject —
        `describePurpose` turns `alert.fee.due_reminder` into "Fee due reminder"
        — and the preview below is the message itself.
      */
      title: row.campaign_title?.trim() || describePurpose(row.purpose),
      // The one rule, named once. See `familyVisibleBody`: a credential row is
      // kept but silent, because `preview` really can hold a live password.
      body: familyVisibleBody(row.purpose, row.preview),
      state: stateOf(row.status),
      reason: row.error?.trim() ? familyReason(row.error) : null,
      at: row.created_at,
      about: row.about?.trim() || null,
      to: row.recipient,
      unread: false,
      attempts: 1,
      /*
        Both of these were returned by the RPC and thrown away here, which left
        the detail page unable to answer the two questions a family asks of a
        circular they did not expect — who sent this, and what is it about.
        Null for an automatic alert: nobody filed it and nobody composed it.
      */
      tag: row.campaign_tag?.trim() || null,
      sender: row.campaign_sender?.trim() || null,
    };
  });

  const fromBell: PortalMessage[] = (bell.data ?? []).map((row: NotificationRow) => ({
    id: row.id,
    source: 'app',
    channel: 'app',
    title: row.title,
    /*
      The same rule as the log arm, on a table that cannot hold a credential
      today — the bell is written by `notify_users`/`notify_role` and nothing
      credential-shaped calls either. It is applied anyway because `category` is
      free text a caller chooses, and because a rule enforced on one of two arms
      is a rule the other arm is free to forget — which is how the log arm came
      to carry a password in the first place.
    */
    body: familyVisibleBody(row.category, row.body),
    state: 'received',
    reason: null,
    at: row.created_at,
    about: null,
    to: null,
    unread: row.read_at === null,
    attempts: 1,
    /*
      A bell item has neither. `category` is the staff side's own slug ('fees',
      'admission') rather than something an office composed, and printing it as
      a filing tag would put a database value in a family's sentence.
    */
    tag: null,
    sender: null,
    /*
      `row.link` is deliberately dropped.

      Bell items are written by the staff side and point at staff addresses —
      `/communication/alerts`, `/communication/message/campaign/…`, and for a
      published result `/my/results`, which is the STUDENT portal. Every one of
      them either refuses a parent or lands them in the wrong product, so a
      tappable row here would be a broken promise on most of the list. The
      body is the message; the launcher is how a family reaches the page.
    */
  }));

  /*
    Only what REACHED this family. A text the gateway refused, or one never
    attempted, did not arrive — and telling the family so, with the provider's
    reason, is the sender's business, not theirs. The office sees every failure
    under Sent and on the campaign's recipient list. The Flutter app applies the
    same rule (`_reached` in `parent_screens2.dart`).
  */
  const items = collapse(
    [...fromLog, ...fromBell]
      .filter((item) => item.state !== 'failed' && item.state !== 'not_sent')
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)),
  );

  return { items, truncated: rows.length >= LIMIT };
}

/**
 * One message, by its address.
 *
 * Reads the whole window and picks one out of it rather than asking the
 * database for a single row, which is the right trade here and not laziness:
 * `my_message_history` resolves the caller's address spellings before it can
 * filter anything, so a one-row call costs the same setup as a three-hundred
 * row one — and the alternative is a second definer function taking a row id,
 * which is the shape where possessing a uuid becomes the permission.
 *
 * A message outside the window is `null`, which is the same answer as a
 * message belonging to another family, and the page turns both into a 404. "It
 * exists but is not yours" is itself a disclosure.
 */
export async function findMessage(source: string, id: string): Promise<PortalMessage | null> {
  if (source !== 'log' && source !== 'app') return null;
  const { items } = await loadMessageHistory();
  return items.find((item) => item.source === source && item.id === id) ?? null;
}
