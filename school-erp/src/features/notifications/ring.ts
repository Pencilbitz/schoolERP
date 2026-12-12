import 'server-only';

import { after } from 'next/server';

import { ALERT_MODULES, type AlertModule } from '@/features/communication/alert-catalogue';
import { sendPush } from '@/lib/messaging/send';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Tell somebody something: the bell row AND their device, in one act.
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 * This product had two notification systems that never met. `notifications`
 * (0012) is the bell — written by a dozen features, carrying a `title`, a
 * `body` and, crucially, a `link` already aimed at the right shell. `sendPush`
 * is FCM. Nothing connected them: `sendPush` had exactly two references in the
 * tree, both inside the campaign outbox, so the ONLY thing that could ever
 * reach a phone was a message somebody composed by hand on
 * /communication/compose.
 *
 * Everything that actually happens in a school — a ticket landing in your
 * queue, a reply, a reassignment — rang the in-app bell and stopped there. A
 * clerk with the tab closed and the app installed learned about none of it
 * until they next opened the ERP, which is precisely the moment a notification
 * is no longer needed.
 *
 * ── The row is the record; the push is a doorbell ──────────────────────────
 * Nothing is sent that is not already a row. That is what makes the push
 * disposable: it is not retried, it is not queued, and a device that was off
 * loses nothing, because the bell still holds it and `/notifications` still
 * lists it. It also means this function has one hard rule — a failure to ring
 * must never be a failure to record. The insert is awaited and reported; the
 * push is deferred and swallowed.
 *
 * ── Why `after()` and not a floating promise ───────────────────────────────
 * Because a serverless invocation can be torn down the moment its response is
 * written, and a dangling promise is then simply never delivered. `after()` is
 * how the rest of this codebase defers a send past the response — see
 * `notifyAlert` — and it is the same reason here.
 *
 * ── Why the outbox is bypassed ─────────────────────────────────────────────
 * The outbox exists to pace, retry and bill a CAMPAIGN of thousands. This is a
 * working notice to between one and a few dozen people, it carries a deep link
 * the outbox has no column for, and `sendPush` already takes a rate-limit slot
 * per device and prunes whatever FCM calls dead. Queueing it would buy retries
 * for something whose whole value expires in minutes, and would lose the link.
 */
export interface BellRing {
  schoolId: string;
  /** The people to tell. Deduplicated here; empty is a no-op. */
  profileIds: readonly (string | null | undefined)[];
  title: string;
  body: string;
  kind?: 'info' | 'success' | 'warning' | 'error';
  /** The bell's own grouping — 'helpdesk', 'fees', 'exams'. */
  category: string;
  /**
   * The module the push opt-out is read against (0525).
   *
   * Omit for a notice that is not declinable — the bell is always written
   * either way, because `notification_preferences` governs the CHANNELS a
   * school may reach somebody on, never whether work may appear in their own
   * queue.
   */
  module?: AlertModule;
  /** Where tapping it lands. A path, already aimed at the reader's shell. */
  link?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /**
   * Whoever caused this, who is never told about their own act.
   *
   * Every caller was already filtering this by hand, and one of them forgot —
   * so it is an argument rather than a convention.
   */
  exceptProfileId?: string | null;
}

export async function ringBell(input: BellRing): Promise<void> {
  const targets = [
    ...new Set(
      input.profileIds.filter(
        (id): id is string => Boolean(id) && id !== input.exceptProfileId,
      ),
    ),
  ];
  if (targets.length === 0) return;

  const admin = createAdminClient();

  const { error } = await admin.from('notifications').insert(
    targets.map((userId) => ({
      school_id: input.schoolId,
      user_id: userId,
      title: input.title,
      body: input.body,
      kind: input.kind ?? 'info',
      category: input.category,
      link: input.link ?? null,
      entity_type: input.entityType ?? null,
      entity_id: input.entityId ?? null,
    })),
  );

  if (error) {
    // Reported and not thrown: a bell that failed to ring must not undo the
    // deed it was announcing. Same contract the helpdesk notifier has always
    // had, stated in one place now.
    console.error(`[ring] bell insert failed (${input.category}):`, error.message);
    return;
  }

  // `module` passed as given: omitted on a ring means "not declinable".
  pushBell({ ...input, profileIds: targets, module: input.module ?? null });
}

/**
 * The doorbell half of `ringBell`, for bell rows that were written some other
 * way: the `notify_users` / `notify_role` RPCs and the exam publication sweep.
 *
 * Those wrote the row and stopped, so a visitor at the gate, an enquiry handed
 * to a counsellor, a fee reminder or a published result appeared in the bell
 * of an OPEN app and never reached a phone in a pocket. Call this only after
 * the rows are written, for the same people: the row is still the record and
 * this is still disposable, deferred past the response and never thrown.
 *
 * Trusted: it does not check who is asking. Anything a browser can reach
 * (a `'use server'` export) must decide that before calling it.
 */
export function pushBell(input: {
  schoolId: string;
  profileIds: readonly (string | null | undefined)[];
  title: string;
  body?: string | null;
  category?: string | null;
  link?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  exceptProfileId?: string | null;
  /** Opt-out module. Omitted: the category, when it is one. `null`: none. */
  module?: AlertModule | null;
}): void {
  const targets = [
    ...new Set(
      input.profileIds.filter(
        (id): id is string => Boolean(id) && id !== input.exceptProfileId,
      ),
    ),
  ];
  if (!input.schoolId || targets.length === 0 || !input.title) return;

  const category = input.category ?? 'general';
  // The opt-out is read per module; a category that is not one has none.
  const optOutModule =
    input.module === null
      ? undefined
      : (input.module ??
        ((ALERT_MODULES as readonly string[]).includes(category)
          ? (category as AlertModule)
          : undefined));

  after(async () => {
    const declined = await loadPushDeclines(input.schoolId, targets, optOutModule);

    await Promise.all(
      targets
        .filter((profileId) => !declined.has(profileId))
        .map((profileId) =>
          sendPush(
            {
              schoolId: input.schoolId,
              purpose: `notification.${category}`,
              entityType: input.entityType ?? null,
              entityId: input.entityId ?? null,
              recipientProfileId: profileId,
            },
            profileId,
            input.title,
            input.body ?? '',
            { link: input.link ?? null },
          ).catch(() => undefined),
        ),
    );
  });
}

/**
 * Who has switched this module's push off.
 *
 * Read directly rather than through `loadPreferences`, which is keyed on an
 * `AlertEventKey` — these notices are not catalogue events and have no key. The
 * table is the same one and the rule is the same: it stores DISAGREEMENTS only,
 * so an empty result means everybody is still opted in (0525).
 *
 * A failed read returns nobody rather than everybody. The alternative is a
 * database hiccup silencing every notification in the school, which is a far
 * worse failure than one person getting a push they had asked not to have.
 */
async function loadPushDeclines(
  schoolId: string,
  profileIds: readonly string[],
  module: AlertModule | undefined,
): Promise<Set<string>> {
  if (!module) return new Set();

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('notification_preferences')
    .select('profile_id')
    .eq('school_id', schoolId)
    .eq('module', module)
    .eq('channel', 'push')
    // `is_enabled`, which is the column 0525 actually created — and the only
    // interesting state is the row that says false.
    .eq('is_enabled', false)
    .in('profile_id', profileIds);

  if (error) {
    console.error('[ring] push opt-out read failed:', error.message);
    return new Set();
  }

  return new Set((data ?? []).map((row) => row.profile_id));
}
