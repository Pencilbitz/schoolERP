import 'server-only';

import {
  DUES_CHANNELS,
  type DuesChannel,
  type ReminderSummary,
} from '@/features/fees/dues-audience';
import { postDuesChat } from '@/features/fees/dues-chat';
import type { DuesContact } from '@/features/fees/dues-recipients';
import {
  DUES_PURPOSE,
  DUES_TEMPLATE_KEY,
  duesChat,
  duesEmailBody,
  duesEmailSubject,
  duesNotification,
  duesSms,
} from '@/features/fees/sms-template';
import { notifyUsers } from '@/features/notifications/actions';
import { sendEmail, sendSms, sendWhatsapp, type SendOutcome } from '@/lib/messaging/send';

/**
 * One family, told what they owe, on every channel the school picked.
 *
 * Thin on purpose: composing lives in `sms-template.ts` (which the settings
 * screen also reads, so the published DLT text and the sent text cannot drift),
 * dispatch lives in `lib/messaging`, recipients come from `dues-recipients.ts`,
 * chat posting lives in `dues-chat.ts`, and this is the seam that knows a fee
 * reminder is made of all five.
 *
 * ── Why nothing is required ────────────────────────────────────────────────
 * A school with SMS only, a family with no email, a gateway having a bad
 * afternoon — each produces an outcome the caller reports rather than an error
 * that stops the run, and `message_log` keeps the record either way. Ten
 * families reminded and two unreachable is the ordinary result of chasing fees,
 * not a failure.
 *
 * ── Why addresses are deduplicated and recipients are not ──────────────────
 * A school ticks Father, Mother and Guardian because it wants the family
 * reached, not because it has checked whether those are three different
 * numbers — and in most records the guardian's mobile IS the father's. Sending
 * on the address rather than on the recipient means ticking all three costs one
 * SMS when the school holds one number and three when it holds three, which is
 * what the clerk meant both times.
 */

export interface DuesReminderContext {
  schoolId: string;
  schoolName: string;
  actorId: string | null;
  /** The date the figures were read on. Printed in the message. */
  asOn: string;
}

export interface DuesReminderTarget {
  studentId: string;
  studentName: string;
  className: string | null;
  outstanding: number;
  overdue: number;
  /** Already narrowed to the recipients the school ticked. */
  contacts: DuesContact[];
}

export interface DuesOutcome {
  channel: DuesChannel;
  status: 'sent' | 'failed' | 'skipped';
  /** A sentence for a person: rolled up into the toast, stored in the log. */
  detail: string;
}

/**
 * `lib/messaging` and this module speak overlapping, unequal vocabularies.
 *
 * It gained `push` when push gained a provider; this module's five are
 * sms/email/whatsapp plus its own `notification` and `chat`, which no gateway
 * sends. A fee reminder never asks `lib/messaging` for a push — `remindDues`
 * calls sendSms/sendEmail/sendWhatsapp and nothing else — so the case is
 * unreachable rather than unhandled, and it is mapped to `notification` (the
 * in-app rung, which is what a push IS to this module) rather than cast away.
 * A cast would have compiled and then written an unknown channel into a report
 * that counts by channel.
 */
function fromSend(outcome: SendOutcome): DuesOutcome {
  const channel: DuesChannel = outcome.channel === 'push' ? 'notification' : outcome.channel;
  return { channel, status: outcome.status, detail: outcome.detail };
}

function uniq(values: (string | null)[]): string[] {
  const seen = new Set<string>();
  for (const value of values) {
    if (value) seen.add(value);
  }
  return [...seen];
}

/** Case and spacing are not part of an email address for this purpose. */
function uniqEmails(values: (string | null)[]): string[] {
  const seen = new Map<string, string>();
  for (const value of values) {
    if (!value) continue;
    const key = value.trim().toLowerCase();
    if (!seen.has(key)) seen.set(key, value.trim());
  }
  return [...seen.values()];
}

export async function deliverDuesReminder(
  context: DuesReminderContext,
  target: DuesReminderTarget,
  channels: DuesChannel[],
): Promise<DuesOutcome[]> {
  const log = {
    schoolId: context.schoolId,
    actorId: context.actorId,
    purpose: DUES_PURPOSE,
    entityType: 'students',
    entityId: target.studentId,
  };

  const phones = uniq(target.contacts.map((contact) => contact.phone));
  const emails = uniqEmails(target.contacts.map((contact) => contact.email));
  const profileIds = uniq(target.contacts.map((contact) => contact.profileId));

  const smsBody = duesSms(target.outstanding, target.studentName, context.asOn);
  const { plain, html } = duesEmailBody(
    context.schoolName,
    target.studentName,
    target.className,
    target.outstanding,
    target.overdue,
    context.asOn,
  );

  const work: Promise<DuesOutcome[]>[] = [];

  if (channels.includes('sms')) {
    work.push(
      // An empty list still calls once, with no number. That is deliberate:
      // `sendSms(null)` writes the skipped row and returns "No mobile number on
      // file", which is the fact the office needs. Silence would read as sent.
      Promise.all(
        (phones.length ? phones : [null]).map((phone) =>
          sendSms(log, phone, smsBody, { key: DUES_TEMPLATE_KEY }).then(fromSend),
        ),
      ),
    );
  }

  if (channels.includes('whatsapp')) {
    work.push(
      Promise.all(
        (phones.length ? phones : [null]).map((phone) =>
          sendWhatsapp(log, phone, plain).then(fromSend),
        ),
      ),
    );
  }

  if (channels.includes('email')) {
    work.push(
      Promise.all(
        (emails.length ? emails : [null]).map((email) =>
          sendEmail(log, email, duesEmailSubject(target.studentName), html, plain).then(fromSend),
        ),
      ),
    );
  }

  if (channels.includes('notification')) {
    work.push(notifyPortal(target, context, profileIds));
  }

  if (channels.includes('chat')) {
    work.push(chatFamily(target, context, profileIds));
  }

  const results = await Promise.all(work);
  return results.flat();
}

/**
 * The bell inside the portal.
 *
 * One call for the whole family rather than one per parent: `notify_users`
 * takes a list, writes a row each, and only for profiles inside the caller's
 * own school (0012) — so a stale `profile_id` pointing at another tenant writes
 * nothing rather than leaking a fee figure.
 *
 * Reported as ONE outcome regardless of how many rows were written, because
 * "the portal was told" is one fact about this family. Counting it per parent
 * would make the toast say 14 sent for seven families and misrepresent what the
 * SMS column means beside it.
 */
async function notifyPortal(
  target: DuesReminderTarget,
  context: DuesReminderContext,
  profileIds: string[],
): Promise<DuesOutcome[]> {
  if (profileIds.length === 0) {
    return [
      {
        channel: 'notification',
        status: 'skipped',
        detail: 'No one in this family has an activated portal login.',
      },
    ];
  }

  const { title, body } = duesNotification(
    target.studentName,
    target.outstanding,
    target.overdue,
    context.asOn,
  );

  const result = await notifyUsers({
    userIds: profileIds,
    title,
    body,
    kind: target.overdue > 0 ? 'warning' : 'info',
    category: 'fees',
    link: '/parent/fees',
    entityType: 'students',
    entityId: target.studentId,
  });

  if (!result.ok) {
    return [
      { channel: 'notification', status: 'failed', detail: result.error ?? 'The bell could not be written.' },
    ];
  }

  return [
    (result.data ?? 0) > 0
      ? { channel: 'notification', status: 'sent', detail: 'Portal notification posted.' }
      : {
          channel: 'notification',
          status: 'skipped',
          detail: 'No active portal login matched this family.',
        },
  ];
}

/**
 * The thread the family already has with the office.
 *
 * Reported as ONE outcome for the same reason the bell is: "the family was
 * messaged" is one fact, and counting it per parent would make the toast say
 * fourteen for seven families and misrepresent the SMS column beside it. The
 * per-thread count survives in the detail sentence.
 *
 * Not written to `message_log`. That table records what left the school through
 * a gateway — who was charged for what, and what the provider said back — and a
 * chat message left through none: it is a row in this product's own `messages`
 * table, visible in the thread, which is a better record than a log line. The
 * same is true of the bell, and neither is logged.
 */
async function chatFamily(
  target: DuesReminderTarget,
  context: DuesReminderContext,
  profileIds: string[],
): Promise<DuesOutcome[]> {
  const result = await postDuesChat(
    context.schoolId,
    context.actorId,
    profileIds,
    duesChat(
      context.schoolName,
      target.studentName,
      target.outstanding,
      target.overdue,
      context.asOn,
    ),
  );

  return [{ channel: 'chat', ...result }];
}

/* -------------------------------------------------------------------------- */
/* Rolling many families up into one answer                                   */
/* -------------------------------------------------------------------------- */

/**
 * The tally a clerk reads after pressing Send.
 *
 * Split by channel because the channels fail for different reasons and the
 * fixes are different people's jobs: "40 SMS skipped" is a gateway nobody
 * switched on, "40 emails skipped" is an office that never collected email
 * addresses, and one number covering both tells you neither.
 */
export function emptySummary(): ReminderSummary {
  return {
    families: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    byChannel: DUES_CHANNELS.map((channel) => ({ channel, sent: 0, failed: 0, skipped: 0 })),
    notes: [],
  };
}

export function tally(summary: ReminderSummary, outcomes: DuesOutcome[], seen: Set<string>): void {
  for (const outcome of outcomes) {
    summary[outcome.status] += 1;

    const row = summary.byChannel.find((entry) => entry.channel === outcome.channel);
    if (row) row[outcome.status] += 1;

    // The reasons, once each. Ten families with no number on file is one
    // problem, not ten.
    if (outcome.status !== 'sent' && !seen.has(outcome.detail)) {
      seen.add(outcome.detail);
      summary.notes.push(outcome.detail);
    }
  }
}

/** Only the channels that did something. The rest are noise in a toast. */
export function activeChannels(summary: ReminderSummary) {
  return summary.byChannel.filter((row) => row.sent + row.failed + row.skipped > 0);
}
