'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import {
  ALERT_EVENTS,
  alertEvent,
  defaultContent,
  defaultTemplateName,
  type AlertChannel,
} from '@/features/communication/alert-catalogue';
import {
  alertRuleSchema,
  alertTextSchema,
  communicationTemplateSchema,
  SMS_LIKE_CHANNELS,
} from '@/features/communication/schema';
import type { CommunicationAudience, TemplateApprovalStatus } from '@/types/database';

const PATHS = ['/communication', '/communication/alerts', '/communication/templates'];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
}

/* -------------------------------------------------------------------------- */
/* Rules                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Switch one automatic alert on or off, and say how it goes out.
 *
 * Upsert rather than insert-or-update by hand: the screen shows every event in
 * the catalogue whether or not the school has ever touched it, so the first
 * flick of any switch is an insert and every one after it is an update, and the
 * caller has no business knowing which. `(school_id, event_key)` is unique, so
 * the database decides.
 *
 * `school_id` is stamped from the session and never read from the payload —
 * the same rule as every other write in this application. RLS would refuse a
 * foreign one anyway; this is so the refusal never has to happen.
 */
export async function saveAlertRule(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = alertRuleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  // An event this build has never heard of cannot be armed. The catalogue is
  // the only thing that knows what would fire, so a rule naming something
  // outside it is a row nothing will ever read.
  if (!alertEvent(parsed.data.event_key)) {
    return fail('That alert is not one this version knows about.');
  }

  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('communication_alert_rules')
      .upsert(
        {
          school_id: session.schoolId,
          event_key: parsed.data.event_key,
          is_enabled: parsed.data.is_enabled,
          channels: parsed.data.channels,
          audience: parsed.data.audience,
          lead_days: parsed.data.lead_days,
          send_hour: parsed.data.send_hour,
          note: parsed.data.note,

          /* Who exactly hears it (0299). Written on every save, including as
           * empty arrays: a school that clears the class list is saying "back
           * to everybody", and a save that skipped empties would make that the
           * one decision this screen cannot record. */
          class_ids: parsed.data.class_ids,
          section_ids: parsed.data.section_ids,
          department_ids: parsed.data.department_ids,
          staff_ids: parsed.data.staff_ids,
          footer_note: parsed.data.footer_note,

          updated_by: session.userId,
        },
        { onConflict: 'school_id,event_key' },
      )
      .select('id')
      .single();

    if (error) return failed(error, { action: 'saveAlertRule' });

    refresh();
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'saveAlertRule' });
  }
}

/* -------------------------------------------------------------------------- */
/* Installing the default text                                                */
/* -------------------------------------------------------------------------- */

interface InstallSummary {
  created: number;
  /** Already had text, and was left exactly as the school wrote it. */
  skipped: number;
}

/**
 * Give an event its default wording on the channels asked for.
 *
 * ── Why an existing template is never overwritten ─────────────────────────
 * A school that has edited the absence message has edited it for a reason —
 * their name for the class teacher, the number the office actually answers on,
 * a sentence the operator made them change to get the registration through.
 * Silently restoring our words would undo weeks of that, and worst of all it
 * would invalidate an approved registration without saying so: the id stays on
 * the row while the body no longer matches it, which is precisely the
 * accepted-then-dropped failure this module exists to prevent.
 *
 * So this only ever fills gaps, and reports how many it left alone.
 */
async function install(
  eventKeys: string[],
  channels?: AlertChannel[],
): Promise<ActionResult<InstallSummary>> {
  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const events = eventKeys
      .map((key) => alertEvent(key))
      .filter((event): event is NonNullable<typeof event> => event !== null);

    if (events.length === 0) return fail('Nothing to install — no such alert.');

    // Everything this school already holds, in one read. Asked per event it
    // would be one round trip per row on an "install everything" press, which
    // is seventy-odd of them.
    //
    // Every NAME too, not just the event-bound ones: `(school_id, name)` is
    // unique across the whole table, so a school that happens to have called
    // something "Fees · Fee due reminder (SMS)" by hand would otherwise take
    // the whole batch down with a 23505 — and the school would be told that
    // seventy bodies failed because of one they wrote last year.
    const { data: existing, error: readError } = await supabase
      .from('communication_templates')
      .select('name, event_key, channel');

    if (readError) return failed(readError, { action: 'install' });

    const held = new Set(
      (existing ?? [])
        .filter((row) => row.event_key)
        .map((row) => `${row.event_key}::${row.channel}`),
    );

    // Names claimed as we go as well as names already on file: two events in
    // one batch can only collide with each other through this set.
    const names = new Set((existing ?? []).map((row) => row.name));

    function claimName(preferred: string): string {
      if (!names.has(preferred)) {
        names.add(preferred);
        return preferred;
      }
      for (let suffix = 2; suffix < 100; suffix += 1) {
        const candidate = `${preferred} ${suffix}`;
        if (!names.has(candidate)) {
          names.add(candidate);
          return candidate;
        }
      }
      // Ninety-nine templates of one name is not a case worth more code than
      // this; the insert will refuse it and say so.
      return preferred;
    }

    /**
     * Typed, not `Record<string, unknown>`.
     *
     * The generated client rejects a loose bag outright — which is the point of
     * it. Writing the shape out means a column renamed in `types/database.ts`
     * breaks this file at compile time rather than at the first press of the
     * install button.
     */
    const rows: {
      school_id: string;
      name: string;
      title: string;
      body: string;
      channel: AlertChannel;
      audience: CommunicationAudience;
      category: string;
      event_key: string;
      approval_status: TemplateApprovalStatus;
      is_active: boolean;
    }[] = [];
    let skipped = 0;

    for (const event of events) {
      // The channels asked for, narrowed to the ones this event is worth
      // sending on. Installing a push body for a gate pass would put a row in
      // the picker that nobody will ever choose.
      const wanted = (channels ?? event.channels).filter((channel) =>
        event.channels.includes(channel),
      );

      for (const channel of wanted) {
        if (held.has(`${event.key}::${channel}`)) {
          skipped += 1;
          continue;
        }

        const content = defaultContent(event, channel);
        const needsApproval = SMS_LIKE_CHANNELS.includes(
          channel as (typeof SMS_LIKE_CHANNELS)[number],
        );

        rows.push({
          school_id: session.schoolId,
          name: claimName(defaultTemplateName(event, channel)),
          title: content.title,
          body: content.body,
          channel,
          audience: event.audience,
          category: event.module,
          event_key: event.key,
          /**
           * `draft`, not `none`, for SMS and WhatsApp — the text exists and has
           * been registered with nobody. Starting them at `none` would say the
           * registration is not required, and a school would discover otherwise
           * when the messages stopped arriving.
           */
          approval_status: needsApproval ? 'draft' : 'none',
          is_active: true,
        });
      }
    }

    if (rows.length === 0) {
      return ok({ created: 0, skipped });
    }

    const { error } = await supabase.from('communication_templates').insert(rows);

    if (error) {
      // Both unique constraints are handled above — the event/channel pairs by
      // `held`, the names by `claimName` — so a 23505 here means somebody else
      // installed the same thing while this ran. Its own sentence, because
      // "duplicate key" tells a clerk nothing.
      if ((error as { code?: string }).code === '23505') {
        return fail('Someone else added these templates a moment ago. Reload the page.');
      }
      return failed(error, { action: 'wanted' });
    }

    refresh();
    return ok({ created: rows.length, skipped });
  } catch (error) {
    return failed(error, { action: 'wanted' });
  }
}

/** One event, on the channels the school ticked (or the catalogue's own). */
export async function installAlertTemplates(
  eventKey: string,
  channels?: AlertChannel[],
): Promise<ActionResult<InstallSummary>> {
  return install([eventKey], channels);
}

/** Every event of one module. The button a school presses once, on day one. */
export async function installModuleTemplates(
  module: string,
): Promise<ActionResult<InstallSummary>> {
  const keys = ALERT_EVENTS.filter((event) => event.module === module).map((event) => event.key);
  if (keys.length === 0) return fail('That module has no alerts to install.');
  return install(keys);
}

/** The whole catalogue. Seventy-odd bodies, none of them armed. */
export async function installAllAlertTemplates(): Promise<ActionResult<InstallSummary>> {
  return install(ALERT_EVENTS.map((event) => event.key));
}

/* -------------------------------------------------------------------------- */
/* Editing the words                                                          */
/* -------------------------------------------------------------------------- */

interface TextSaved {
  /**
   * True when this save pulled an approved registration back to draft.
   *
   * Returned rather than merely done, because the school has to be TOLD. An
   * operator matches a transactional SMS against the registered text character
   * for character; a body edited under an approved id is accepted by the
   * gateway and dropped downstream, which is silence nobody can debug. Saying
   * "your approval no longer covers this" at the moment of the edit is the only
   * place this application can turn that silence into a sentence.
   */
  approvalReset: boolean;
}

/**
 * Rewrite what one alert says on one channel.
 *
 * ── Why here and not on the templates screen ──────────────────────────────
 * Because "make it stop" and "make it say this instead" are the two questions
 * this screen exists to answer, and until now it answered only the first: the
 * text was printed, read-only, in a preview dialog, and changing a word meant
 * finding the same template again in a list of four hundred hand-composed
 * notices next door. The alert is the thing a school thinks in; the template
 * row is the storage.
 *
 * The templates screen still owns everything else about the row — its name, its
 * approval trail, whether it is active — and this writes none of that. The one
 * exception is the approval status itself, and only downwards: see `TextSaved`.
 */
export async function saveAlertText(input: unknown): Promise<ActionResult<TextSaved>> {
  const parsed = alertTextSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const event = alertEvent(parsed.data.event_key);
  if (!event) return fail('That alert is not one this version knows about.');

  // A body on a channel the event does not send on is a row that will never be
  // read — and a school that wrote it would reasonably believe it would.
  if (!event.channels.includes(parsed.data.channel)) {
    return fail(`${event.title} does not go out by ${parsed.data.channel}.`);
  }

  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data: existing, error: readError } = await supabase
      .from('communication_templates')
      .select('id, body, approval_status, dlt_template_id')
      .eq('event_key', parsed.data.event_key)
      .eq('channel', parsed.data.channel)
      .maybeSingle();

    if (readError) return failed(readError, { action: 'saveAlertText' });

    /* ── First edit of an alert the school never installed ────────────────
     *
     * Fill the row from the catalogue rather than refusing. A school that opens
     * the absence alert, changes one sentence and presses save has said
     * everything needed; making them press "write the default text" first, so
     * that they may then replace it, is a step that exists only because of how
     * this is stored. */
    if (!existing) {
      const needsApproval = SMS_LIKE_CHANNELS.includes(
        parsed.data.channel as (typeof SMS_LIKE_CHANNELS)[number],
      );

      const { error } = await supabase.from('communication_templates').insert({
        school_id: session.schoolId,
        name: defaultTemplateName(event, parsed.data.channel),
        title: parsed.data.title,
        body: parsed.data.body,
        channel: parsed.data.channel,
        audience: event.audience,
        category: event.module,
        event_key: event.key,
        approval_status: needsApproval ? 'draft' : 'none',
        is_active: true,
      });

      if (error) {
        // (school_id, name) is unique across the whole table, and the name is
        // the catalogue's — so this is a school that composed a notice under
        // exactly that name by hand. Its own sentence, because "duplicate key"
        // sends a clerk looking for a second alert that does not exist.
        if ((error as { code?: string }).code === '23505') {
          return fail(
            `A template called "${defaultTemplateName(event, parsed.data.channel)}" already ` +
              'exists. Rename it under Communication → Templates, then save this again.',
          );
        }
        return failed(error, { action: 'saveAlertText' });
      }

      refresh();
      return ok({ approvalReset: false });
    }

    /* ── The edit that invalidates a registration ─────────────────────────── */
    const bodyChanged = existing.body.trim() !== parsed.data.body.trim();
    const wasApproved = existing.approval_status === 'approved';
    const needsApproval = SMS_LIKE_CHANNELS.includes(
      parsed.data.channel as (typeof SMS_LIKE_CHANNELS)[number],
    );
    const approvalReset = bodyChanged && wasApproved && needsApproval;

    const { error } = await supabase
      .from('communication_templates')
      .update({
        title: parsed.data.title,
        body: parsed.data.body,
        ...(approvalReset
          ? {
              approval_status: 'draft' as TemplateApprovalStatus,
              /**
               * The id goes with it, deliberately.
               *
               * Leaving it behind would leave the row asserting that these
               * words carry that registration, which is the exact false claim
               * `communicationTemplateSchema` refuses to let anyone type by
               * hand. It is kept in the approval note so nobody has to go back
               * to the operator's portal to find it again.
               */
              dlt_template_id: null,
              approval_date: null,
              approval_note:
                `Text edited on ${new Date().toISOString().slice(0, 10)}; the previous ` +
                `registration${existing.dlt_template_id ? ` (${existing.dlt_template_id})` : ''} ` +
                'no longer matches and must be submitted again.',
            }
          : {}),
      })
      .eq('id', existing.id);

    if (error) return failed(error, { action: 'saveAlertText' });

    refresh();
    return ok({ approvalReset });
  } catch (error) {
    return failed(error, { action: 'saveAlertText' });
  }
}

/**
 * Put one channel's wording back to what this build ships.
 *
 * The counterpart to the edit, and the reason the edit is safe to offer: a
 * school that has made a mess of the absence SMS at nine in the morning needs a
 * way back that does not involve support. It restores the catalogue text
 * exactly, and — being an edit like any other — pulls an approval with it.
 */
export async function resetAlertText(
  eventKey: string,
  channel: AlertChannel,
): Promise<ActionResult<TextSaved>> {
  const event = alertEvent(eventKey);
  if (!event) return fail('That alert is not one this version knows about.');

  const content = defaultContent(event, channel);
  return saveAlertText({ event_key: eventKey, channel, title: content.title, body: content.body });
}

/* -------------------------------------------------------------------------- */
/* The registration trail                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Record where an SMS or WhatsApp registration has got to.
 *
 * Separate from the ordinary template edit on purpose. Changing the body of an
 * approved template invalidates the approval — the operator matches the text
 * word for word — so the two must not be one form where a clerk fixing a typo
 * silently keeps a stale "Approved" badge on a message that will now be
 * dropped. Editing the body elsewhere is a school's business; saying it is
 * approved is a claim, and this is where the claim is made.
 */
export async function updateTemplateApproval(
  id: string,
  input: unknown,
): Promise<ActionResult<null>> {
  const parsed = communicationTemplateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('communication_templates')
      .update({
        sender_id: parsed.data.sender_id,
        dlt_template_id: parsed.data.dlt_template_id,
        approval_status: parsed.data.approval_status,
        approval_date: parsed.data.approval_date,
        approval_note: parsed.data.approval_note,
      })
      .eq('id', id);

    if (error) return failed(error, { action: 'updateTemplateApproval' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateTemplateApproval' });
  }
}
