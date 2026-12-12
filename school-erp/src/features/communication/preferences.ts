import 'server-only';

import { alertEvent } from '@/features/communication/alert-catalogue';
import type { AlertEventKey } from '@/features/communication/alert-catalogue';
import { purposePriority } from '@/features/communication/priority';
import { selectAll } from '@/lib/supabase/select-all';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * What a person has declined, and what they may not decline.
 *
 * ── The shape of the answer ───────────────────────────────────────────────
 * `notification_preferences` stores only the disagreements — absence means
 * enabled, for the reason 0525 gives. So this module's job is to turn "the
 * handful of rows these people have written" into a question the sender can
 * ask per person per channel, and to answer `false` for everybody who has
 * never expressed an opinion, which is nearly everybody.
 *
 * ── Rung 1 is not negotiable ──────────────────────────────────────────────
 * `priority.ts` holds the list and states the test: is the message worthless
 * if it arrives an hour late? A passcode, a child taken ill, the school shut.
 * Somebody who has declined SMS has declined the fee reminder — not the
 * sentence telling them their child is unwell. So an urgent event skips this
 * table entirely and `declined()` answers `false` for everyone.
 *
 * That check lives here rather than in the database because the rungs live in
 * code beside the catalogue, deliberately: a column a school could edit is a
 * column the first school will use to promote its newsletter into the band
 * nobody may decline.
 */

/** Channels a person may switch off. `notice` is absent on purpose — see 0525. */
export type PreferenceChannel = 'sms' | 'email' | 'whatsapp' | 'push';

export interface PreferenceSet {
  /**
   * Has this person switched this channel off for this module?
   *
   * `false` for anybody with no row, and `false` for everybody when the event
   * is urgent — so a caller can ask without knowing which of those it is.
   */
  declined(profileId: string | null, channel: string): boolean;
  /** True when the event outranks preferences entirely. For the log line. */
  readonly urgent: boolean;
  /** How many opt-outs were actually loaded. For the log line. */
  readonly loaded: number;
}

/** Nobody has declined anything — the answer for an urgent event, and for none. */
function permissive(urgent: boolean): PreferenceSet {
  return { declined: () => false, urgent, loaded: 0 };
}

/**
 * Load the opt-outs relevant to one event and one set of people.
 *
 * Read with the service role: a sweep has no session, and the rows belong to
 * the recipients rather than to whoever (or whatever) is sending. The school is
 * passed in by the caller from a context it has already established — never
 * from a request body.
 *
 * Scoped to the module the event belongs to, so a fee run reads fee opt-outs
 * and not the other fourteen modules' worth.
 */
export async function loadPreferences(input: {
  schoolId: string;
  eventKey: AlertEventKey;
  profileIds: (string | null)[];
}): Promise<PreferenceSet> {
  /**
   * `alert.` FIRST, and this is not decoration.
   *
   * `purposePriority` consults the urgent ladder only for a purpose spelled
   * `alert.<key>` — that is the spelling the dispatcher queues under. Given a
   * bare `health.incident_alert` it matches nothing and returns rung 5, so
   * asking it the obvious way would have made NO event urgent and left an
   * emergency suppressible by somebody who had switched SMS off months ago.
   * A unit test caught it; nothing else would have, because the failure is a
   * message that does not arrive.
   */
  const urgent = purposePriority(`alert.${input.eventKey}`) === 1;
  if (urgent) return permissive(true);

  const event = alertEvent(input.eventKey);
  if (!event) return permissive(false);

  const ids = [...new Set(input.profileIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return permissive(false);

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('notification_preferences')
    .select('profile_id, channel, is_enabled')
    .eq('school_id', input.schoolId)
    .eq('module', event.module)
    .eq('is_enabled', false)
    .in('profile_id', ids);

  if (error) {
    /**
     * Fail OPEN, and say so.
     *
     * A preferences read that fails is a database blip; treating it as "they
     * declined" would silently suppress a school's messages on the strength of
     * an error nobody saw. Sending something somebody had opted out of is the
     * lesser of the two, and it is recoverable — the next send respects it.
     */
    console.error('notification_preferences read failed; sending anyway', error.message);
    return permissive(false);
  }

  const off = new Set((data ?? []).map((row) => `${row.profile_id}:${row.channel}`));

  return {
    urgent: false,
    loaded: off.size,
    declined: (profileId, channel) =>
      profileId !== null && off.has(`${profileId}:${channel}`),
  };
}

/**
 * The most opt-out rows one school's one module may hold before reading them
 * all stops being cheaper than asking per firing.
 *
 * Every row here is somebody who went to the trouble of switching a channel
 * off, so in practice this is tens — but it is one row per person per channel
 * and nothing stops a school from having thousands. Past this the sweep goes
 * back to asking about the people in front of it, which is an exact answer
 * either way; all that changes is which is the smaller read.
 */
const MODULE_OPT_OUT_CEILING = 20_000;

/**
 * Every opt-out in one school for one event's module, for a whole sweep.
 *
 * ── What this replaces ─────────────────────────────────────────────────────
 * `loadPreferences` above, called once per firing. The scheduled sweep fires
 * one alert per row it finds, so a continuous-absence rule with four hundred
 * children behind it asked this table four hundred times — four hundred reads
 * of the same school's same module, differing only in which profile ids were
 * named.
 *
 * ── Why the answer is identical ────────────────────────────────────────────
 * The per-firing query is this one plus `.in('profile_id', …)`. Dropping that
 * clause returns a superset, and `declined()` is a lookup into it by exactly
 * the key the narrow version used — so for every person either version is
 * asked about, both answer the same. `loaded` is the only field that differs
 * (it counts the school's opt-outs rather than this firing's) and nothing
 * reads it.
 *
 * ── Why the ceiling THROWS its way into a `null` ───────────────────────────
 * A superset is only equivalent if it is complete. A truncated one would
 * under-report declines — it would send to somebody who had switched the
 * channel off, which is the one direction this table exists to prevent — so
 * `selectAll` pages to the end and refuses to return a short answer. If it
 * cannot, this returns `null` and the caller keeps asking per firing.
 */
export async function loadModulePreferences(input: {
  schoolId: string;
  eventKey: AlertEventKey;
}): Promise<PreferenceSet | null> {
  // Both of these decide the answer without reading anything, and they are the
  // same two tests `loadPreferences` makes — see the `alert.` note there.
  const urgent = purposePriority(`alert.${input.eventKey}`) === 1;
  if (urgent) return permissive(true);

  const event = alertEvent(input.eventKey);
  if (!event) return permissive(false);

  const supabase = createAdminClient();

  let rows: { profile_id: string | null; channel: string }[];
  try {
    rows = await selectAll<{ profile_id: string | null; channel: string }>(
      () =>
        supabase
          .from('notification_preferences')
          .select('profile_id, channel')
          .eq('school_id', input.schoolId)
          .eq('module', event.module)
          .eq('is_enabled', false) as never,
      { label: 'notification_preferences/module', maxRows: MODULE_OPT_OUT_CEILING },
    );
  } catch (error) {
    /**
     * Not fail-open, and that is the difference from `loadPreferences`.
     *
     * There, an unreadable table means sending anyway, because the alternative
     * is suppressing a school's messages on the strength of an error nobody
     * saw. Here there is a third option that is better than either: say "no
     * answer", and let the caller ask the narrow question it used to ask.
     */
    console.error(
      'notification_preferences: the module-wide read did not finish; asking per firing',
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }

  const off = new Set(rows.map((row) => `${row.profile_id}:${row.channel}`));

  return {
    urgent: false,
    loaded: off.size,
    declined: (profileId, channel) =>
      profileId !== null && off.has(`${profileId}:${channel}`),
  };
}
