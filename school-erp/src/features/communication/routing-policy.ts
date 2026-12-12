/**
 * Which channel a message goes out on — the DECISION, with nothing to read.
 *
 * ── Why this is separate from `routing.ts` ────────────────────────────────
 * Because the decision is pure and the lookups are not. Everything here is a
 * function of its arguments: a policy, a rung, a list of ticked channels, and
 * what the gateways have already said about this recipient. Nothing in this
 * file touches a database, which is what lets it be tested — and this is logic
 * that decides what a school is billed, so it had better be tested.
 *
 * `routing.ts` next door holds the two reads that feed it.
 *
 * ── Why the money argument lives here ─────────────────────────────────────
 * At 500 schools this platform sends on the order of 500,000 messages a day.
 * SCALE-PLAN prices that at ₹75,000–125,000 PER DAY by SMS. The running cost of
 * this product is messages, not servers, and no amount of query tuning in
 * Sessions H–N will move a number that size. Which channel carries a sentence
 * will.
 *
 * ── Why WhatsApp and not push ─────────────────────────────────────────────
 * The plan's answer was push, at ₹0. That answer does not survive contact with
 * this deployment. The FCM edge function has never been deployed, every
 * tenant's `device_tokens` is empty, `deliver.ts` returns without sending for
 * push, `message_log` has never recorded one, and there is no mobile app — the
 * parent portal is a web page, so "push if the app is installed" means a
 * browser notification permission on a site a parent opens occasionally. FCM v1
 * has no multicast either: one HTTPS request per token, so the plan's "2M
 * messages = 4,000 calls" is really 2M calls.
 *
 * WhatsApp is the lever that exists here. The adapter works, it has sent real
 * messages from this codebase, and an Indian parent already has the app.
 */

import type { MessagePriority } from '@/features/communication/priority';

/* -------------------------------------------------------------------------- */
/* The policy                                                                 */
/* -------------------------------------------------------------------------- */

export type RoutableChannel = 'sms' | 'whatsapp';

export interface RoutingPolicy {
  enabled: boolean;
  preferred: RoutableChannel;
  fallback: RoutableChannel;
  /** At or below this rung the policy is ignored and `urgent` is used. */
  urgentUpTo: number;
  urgent: RoutableChannel;
}

/**
 * What a school with no row gets: nothing changes.
 *
 * Read that as the answer to "what happens on the day this ships" — five
 * hundred schools keep sending exactly what they sent the day before, and the
 * first one to change does so by opening a screen.
 */
export const NO_POLICY: RoutingPolicy = {
  enabled: false,
  preferred: 'whatsapp',
  fallback: 'sms',
  urgentUpTo: 1,
  urgent: 'sms',
};

/* -------------------------------------------------------------------------- */
/* The decision                                                               */
/* -------------------------------------------------------------------------- */

export interface RoutingDecision {
  /** The channel to queue on. */
  channel: RoutableChannel;
  /** Where to go if that channel refuses this recipient outright. Null = nowhere. */
  fallback: RoutableChannel | null;
  /** Why, in one clause, for a log or a screen. */
  because: string;
}

/**
 * Collapse the phone channels a rule ticked into the one message to send.
 *
 * ── The rule, stated once ─────────────────────────────────────────────────
 * A school that ticks both SMS and WhatsApp on an alert today gets BOTH sent,
 * to the same number, for the same event, and pays for both. That is not a
 * feature anybody asked for — it is what happens when a list of channels is
 * read as a list of things to do rather than as a list of ways to reach
 * somebody. With the policy on, the tick list becomes what it reads like: the
 * set of ways this message MAY travel, of which one is chosen.
 *
 * ── Why a rung-1 message ignores all of it ────────────────────────────────
 * A passcode, a health incident, a school closing. SMS lands on a phone with no
 * app, no data connection and nothing in a template approval queue. Saving four
 * rupees on the message that says a child is being taken to hospital is not a
 * saving, and a policy that could be configured into doing it would eventually
 * be configured into doing it.
 *
 * Returns null when there is nothing to collapse — no phone channel was ticked
 * — and the caller queues the other channels exactly as before.
 */
export function routePhoneChannels(
  policy: RoutingPolicy,
  ticked: readonly string[],
  priority: MessagePriority,
  /**
   * Channels this recipient is known not to be reachable on — from
   * `channel_unreachable`, learned the last time a gateway refused them.
   *
   * Passing it is what stops the platform asking Meta the same question about
   * the same number every day for a year.
   */
  unreachable: ReadonlySet<RoutableChannel> = new Set(),
): RoutingDecision | null {
  const phone = (['sms', 'whatsapp'] as const).filter((channel) => ticked.includes(channel));
  if (phone.length === 0) return null;

  const only = (channel: RoutableChannel, because: string): RoutingDecision => ({
    channel,
    fallback: null,
    because,
  });

  // Policy off, or one channel ticked: there is no choice to make. Both ticked
  // with the policy off stays two messages, because that is what the school has
  // been getting and this module does not change anybody's mind for them.
  if (!policy.enabled) return null;

  if (priority <= policy.urgentUpTo) {
    const urgent = phone.includes(policy.urgent) ? policy.urgent : phone[0];
    return only(urgent, 'urgent — sent on the channel that needs no app');
  }

  const preferred = phone.includes(policy.preferred) ? policy.preferred : null;
  const fallback = phone.includes(policy.fallback) ? policy.fallback : null;

  // Known not to be on the preferred channel. Go straight to the other one
  // rather than spending a round trip to be told again.
  if (preferred && !unreachable.has(preferred)) {
    return {
      channel: preferred,
      fallback: fallback && fallback !== preferred ? fallback : null,
      because: `${preferred} first, by this school's policy`,
    };
  }

  if (fallback && !unreachable.has(fallback)) {
    return only(fallback, preferred ? `not reachable on ${preferred}` : 'the only ticked channel');
  }

  /**
   * Unreachable on everything the school ticked, or ticked nothing the policy
   * names. Sent anyway, on the first ticked channel.
   *
   * Refusing here would be this module deciding a parent is unreachable on the
   * strength of something a gateway said once. A number can gain WhatsApp, a
   * SIM can be replaced, and the cost of being wrong is one message sent that
   * might bounce — against a parent who is never told anything again.
   */
  return only(phone[0], 'no reachable channel on record — trying anyway');
}

/* -------------------------------------------------------------------------- */
/* Reading a refusal                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Meta's codes for "this number cannot receive this message, and waiting will
 * not help".
 *
 * ── The honesty note this needs ───────────────────────────────────────────
 * These are from Meta's published Cloud API error reference. They have NOT been
 * checked against a live account, because no school on this deployment has a
 * WhatsApp integration configured yet — `school_integrations` holds four `smtp`
 * rows and nothing else. SCALE-PLAN's own instruction for this case is to make
 * the assumption explicit rather than to guess silently, so:
 *
 *   131026  Message undeliverable — the commonest shape of "no WhatsApp here".
 *   131052  Media download error — not reachability, deliberately absent.
 *   131047  Re-engagement required — a 24-hour window problem, NOT unreachable:
 *           a template will reach them. Deliberately absent.
 *   131031  Account locked. About US, not about the recipient. Absent.
 *
 * Getting this list wrong is not dangerous in the way a silent drop would be:
 * a code wrongly listed sends an SMS that cost slightly more, and a code
 * wrongly omitted retries for an hour and then falls back anyway. Both are
 * visible in `message_log`. Correct it against a real account when one exists.
 */
const WHATSAPP_UNREACHABLE_CODES = new Set(['131026', '131049', '131053']);

/**
 * Text that means the same thing, for the refusals that arrive without a code.
 *
 * Second line of defence only. Matching English is how a gateway changing its
 * wording silently turns a routing rule off, which is why the codes above come
 * first and this exists for the case where Meta's edge answers with something
 * that never reached its own error serialiser.
 */
const WHATSAPP_UNREACHABLE_WORDS =
  /\b(not a whatsapp user|no whatsapp account|not registered on whatsapp|recipient phone number not in allowed list|undeliverable)\b/i;

/**
 * Is this refusal about the RECIPIENT rather than about the moment?
 *
 * The distinction the whole fallback turns on. About the recipient: change
 * channel now, and remember it. About the moment: wait, back off, try again.
 */
export function isUnreachableRefusal(
  channel: string,
  code: string | null | undefined,
  detail: string | null | undefined,
): boolean {
  if (channel !== 'whatsapp') return false;
  if (code && WHATSAPP_UNREACHABLE_CODES.has(code)) return true;
  return Boolean(detail && WHATSAPP_UNREACHABLE_WORDS.test(detail));
}
