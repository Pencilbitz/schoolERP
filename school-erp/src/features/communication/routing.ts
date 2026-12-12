import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import type { MessageRoutingSettingsRow } from '@/types/database';

/**
 * Which channel a message actually goes out on.
 *
 * ── Why this is the largest lever in the scale plan ───────────────────────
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
 *
 * ── What this module will not do ──────────────────────────────────────────
 * Decide for a school. Every one of them starts with no policy row, which means
 * "carry on exactly as you did yesterday": every channel a rule ticks gets its
 * own message. Moving a school's families onto WhatsApp needs a Business
 * account and approved templates — a commercial decision, made on a screen, by
 * somebody who works there.
 */

import {
  NO_POLICY,
  type RoutableChannel,
  type RoutingPolicy,
} from '@/features/communication/routing-policy';

/**
 * Re-exported so callers have one import for routing.
 *
 * The split is about testability — `routing-policy.ts` touches no database and
 * can therefore be unit-tested — and a caller should not have to know which
 * half a symbol lives in.
 */
export {
  NO_POLICY,
  isUnreachableRefusal,
  routePhoneChannels,
  type RoutableChannel,
  type RoutingDecision,
  type RoutingPolicy,
} from '@/features/communication/routing-policy';

/**
 * One read per firing, not one per recipient.
 *
 * A campaign to four hundred parents resolves the policy once and routes four
 * hundred times against the object. The alternative — a read inside the loop —
 * is the exact shape SCALE-PLAN's rule 1 exists to forbid, and at a million
 * messages a day it is a million queries to learn the same five booleans.
 */
export async function loadRoutingPolicy(schoolId: string): Promise<RoutingPolicy> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('message_routing_settings')
    .select('is_enabled, preferred_channel, fallback_channel, urgent_up_to, urgent_channel')
    .eq('school_id', schoolId)
    .maybeSingle();

  // A policy that cannot be read is not a reason to send nothing, and it is not
  // a reason to start economising either. Unreadable reads as absent, which is
  // the behaviour every school had before this table existed.
  if (error || !data) return NO_POLICY;

  const row = data as Pick<
    MessageRoutingSettingsRow,
    'is_enabled' | 'preferred_channel' | 'fallback_channel' | 'urgent_up_to' | 'urgent_channel'
  >;

  return {
    enabled: row.is_enabled,
    preferred: row.preferred_channel,
    fallback: row.fallback_channel,
    urgentUpTo: row.urgent_up_to,
    urgent: row.urgent_channel,
  };
}

/* -------------------------------------------------------------------------- */
/* What the gateways have already told us                                     */
/* -------------------------------------------------------------------------- */

/**
 * Which of these numbers a channel is known to be unable to reach.
 *
 * One query for a whole audience, keyed by recipient. Four hundred parents are
 * four hundred entries in a map and one round trip; asking per parent would be
 * the N+1 this plan exists to remove.
 */
export async function knownUnreachable(
  recipients: readonly string[],
): Promise<Map<string, Set<RoutableChannel>>> {
  const out = new Map<string, Set<RoutableChannel>>();
  const unique = [...new Set(recipients.filter(Boolean))];
  if (unique.length === 0) return out;

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('channel_unreachable')
    .select('channel, recipient')
    .in('recipient', unique);

  // Not knowing is the state this platform was in until 0440, and it sent
  // messages perfectly well. An unreadable table costs a wasted API call per
  // affected parent, not a missed message.
  if (error) return out;

  for (const row of data ?? []) {
    const set = out.get(row.recipient) ?? new Set<RoutableChannel>();
    set.add(row.channel as RoutableChannel);
    out.set(row.recipient, set);
  }

  return out;
}

