import type { createClient } from '@/lib/supabase/server';
import { inFeeYear } from '@/features/fees/year-scope';
import { DEFAULT_TRANSPORT_FEE_SETTINGS } from '@/features/transport/fee-settings-types';

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * The fee head transport fares are billed against — ONE per school per year.
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 * A stop's PRICES live in `school_settings.features.stop_installment_pricing`,
 * but the CHARGE has to hang off a `fee_types` row: the fee card reads the
 * head, the counter posts it into an allocation, and every report groups by
 * it. A stop with prices and no head is priced and unbillable — the card says
 * so, in as many words, and charges nothing.
 *
 * ── Why one head, and not one per stop (0558) ──────────────────────────────
 * This made a head per stop, named `Stop Fee - <stop>`, on the argument that
 * two stops on one route then stay separable in a collection report. The cost
 * was everything else: a forty-stop school got forty fee heads, and every
 * screen that offers a head to pick from — the receipt book mapping, the
 * certificate mapping, the structure builder, concessions, fines, tax
 * overrides — offered forty rows nobody wants to address one at a time.
 * "The transport receipt book" meant ticking forty boxes and re-ticking them
 * whenever a stop was added, which is not a mapping a school can keep right.
 *
 * Per-stop FARES are untouched by this — they are keyed by stop in
 * `stop_installment_pricing` and always were — so Palladam and Vellakinar
 * still cost different amounts. What went is only the ability to split a
 * by-HEAD report by stop, and the transport module's own reports split by stop
 * directly.
 *
 * ── Why the school names it ────────────────────────────────────────────────
 * `transport_fee_settings.feeName`, which Transport → Fee settings already
 * edits and which already defaults to "Transport fee". A school that calls it
 * "Bus Fare" gets a head called Bus Fare, on the receipt and in the report,
 * without a second place to keep in step.
 *
 * Idempotent, and safe to call on every save.
 */
async function transportHeadName(supabase: Client, schoolId: string): Promise<string> {
  const { data } = await supabase
    .from('school_settings')
    .select('features')
    .eq('school_id', schoolId)
    .maybeSingle();

  const features = (data?.features ?? {}) as Record<string, unknown>;
  const settings = (features.transport_fee_settings ?? {}) as { feeName?: string };

  // The same default the settings screen shows, so a school that has never
  // opened it gets the head that screen would have offered.
  return settings.feeName?.trim() || DEFAULT_TRANSPORT_FEE_SETTINGS.feeName;
}

/**
 * The school's transport head for a year, made if it does not exist.
 *
 * ── Why `optional` ─────────────────────────────────────────────────────────
 * A bus seat is opted into: `FeeNature = 'optional'` is what tells the fee
 * engine to bill it only to children who have taken it up. A mandatory head
 * would be charged to every child in the class whether or not they ride.
 */
async function resolveTransportHead(
  supabase: Client,
  schoolId: string,
  /**
   * The academic year the head belongs to (0405).
   *
   * Fee heads are filed under a year. A head created without one is written
   * with a null session and then appears on no year's fee screen — which
   * reproduces exactly the bug this file exists to prevent, a stop priced
   * against a head that charges nobody.
   */
  sessionId: string | null,
): Promise<string | null> {
  const name = await transportHeadName(supabase, schoolId);

  const { data: existing } = await inFeeYear(
    supabase.from('fee_types').select('id').eq('school_id', schoolId).eq('name', name),
    sessionId,
  ).maybeSingle();

  if (existing?.id) return existing.id;

  const { data: created, error } = await supabase
    .from('fee_types')
    .insert({
      school_id: schoolId,
      academic_session_id: sessionId,
      name,
      label: name,
      nature: 'optional',
      is_active: true,
    })
    .select('id')
    .single();

  if (error || !created) return null;
  return created.id;
}

/**
 * Point one stop at the school's transport head.
 *
 * ── Why a stop that already has a head is still repointed ──────────────────
 * It used to return early on any non-null `fee_type_id`, which was right while
 * the head was the stop's own. Now that there is one head for the lot, an early
 * return would strand every stop still carrying a legacy `Stop Fee - …` row on
 * a head 0558 has archived — billing against something no picker shows and no
 * report groups with the rest of the bus money. Nothing else assigns a stop's
 * head, so there is no hand-made choice here to overwrite.
 */
export async function ensureStopFeeHead(
  supabase: Client,
  schoolId: string,
  stop: { id: string; name: string; fee_type_id: string | null },
  sessionId: string | null,
): Promise<string | null> {
  const headId = await resolveTransportHead(supabase, schoolId, sessionId);
  if (!headId) return null;

  if (stop.fee_type_id !== headId) {
    await supabase.from('transport_stops').update({ fee_type_id: headId }).eq('id', stop.id);
  }

  return headId;
}

/**
 * The same, for a workbook that priced many stops at once.
 *
 * One head resolved for the lot and one UPDATE covering every stop, rather than
 * a round trip each: a bulk price list covers every stop on every route, and a
 * school with sixty stops was sixty round trips before there was a single head
 * to point them all at.
 *
 * Returns the names it could not give a head to, so the caller can say so
 * rather than reporting a clean import of prices nobody can be charged.
 */
export async function ensureStopFeeHeads(
  supabase: Client,
  schoolId: string,
  stopIds: string[],
  sessionId: string | null,
): Promise<string[]> {
  if (stopIds.length === 0) return [];

  const ids = [...new Set(stopIds)];

  const { data: stops } = await supabase
    .from('transport_stops')
    .select('id, name, fee_type_id')
    .in('id', ids);

  const headId = await resolveTransportHead(supabase, schoolId, sessionId);

  // Every stop named, not only the ones that had nothing: the head could not be
  // resolved at all, so none of them can be billed and the caller has to say so
  // rather than report a clean import.
  if (!headId) return (stops ?? []).map((stop) => stop.name);

  const stale = (stops ?? []).filter((stop) => stop.fee_type_id !== headId);
  if (stale.length === 0) return [];

  const { error } = await supabase
    .from('transport_stops')
    .update({ fee_type_id: headId })
    .in(
      'id',
      stale.map((stop) => stop.id),
    );

  return error ? stale.map((stop) => stop.name) : [];
}
