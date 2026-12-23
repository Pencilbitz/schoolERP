/**
 * What a send achieved, counted in people.
 *
 * Every campaign writes a copy into the app for each recipient who can sign in,
 * whatever channels it was sent on. That copy was never counted: a school with
 * no email or phone notifications set up saw "0 of 1, 1 failed" on a message
 * its recipient had already opened.
 *
 * Each person counts once. Where an email was written to them, the queue reports
 * what became of it later (0481, 0727). Where none was, the copy in the app is
 * the delivery. Whoever has neither was not reached.
 *
 * No server imports, so `scripts/test/unit` can read it.
 */
import type { ChannelReadiness } from '../../lib/messaging/unsendable';

/** A channel that carries a message to a person. The notice board carries nobody. */
export type Carrier = 'email' | 'push';

/** A channel that was chosen and that this school cannot send on, and why. */
export interface SwitchedOff {
  channel: Carrier;
  why: ChannelReadiness;
}

export interface CampaignReach {
  /** Everybody the campaign was addressed to. */
  recipients: number;
  /** Messages written down for the queue to send. */
  queued: number;
  /** Messages the queue would not take. */
  failed: number;
  /** People who have it in the app and were not emailed. */
  inApp: number;
  /** People with no copy anywhere. */
  missed: number;
  switchedOff: readonly SwitchedOff[];
}

interface Addressed {
  profileId: string | null;
}

export function countReach<T extends Addressed>(input: {
  recipients: readonly T[];
  /** Logins that now hold a copy in the app. */
  told: ReadonlySet<string>;
  emailed: ReadonlySet<T>;
  pushed: ReadonlySet<T>;
}): { inApp: number; missed: number } {
  const { recipients, told, emailed, pushed } = input;

  const byEmail = new Set([...emailed].map((person) => person.profileId));
  const holdsCopy = (person: T) => person.profileId !== null && told.has(person.profileId);

  return {
    // By login, not by recipient: a teacher whose child is here is two
    // recipients with one inbox. 0727 counts the same way.
    inApp: [...told].filter((id) => !byEmail.has(id)).length,
    missed: recipients.filter(
      (person) => !emailed.has(person) && !pushed.has(person) && !holdsCopy(person),
    ).length,
  };
}

/**
 * The counts to store as the campaign goes out. Emails are added to
 * `delivered_count` as the queue sends them.
 */
export function sendCounts(reach: CampaignReach) {
  const missed = reach.missed + reach.failed;
  return { delivered_count: reach.inApp, unreachable_count: missed, failed_count: missed };
}

/** Each cause is put right somewhere different, so each has its own sentence. */
function whyNotSent({ channel, why }: SwitchedOff): string {
  if (channel === 'push') {
    return 'Phone notifications were not sent: they are not set up. Your platform administrator does that.';
  }
  if (why === 'off') return 'Email was not sent: it is switched off for this school.';
  if (why === 'no-identity') {
    return 'Email was not sent: the school profile has no email address to send from.';
  }
  return 'Email was not sent: it is not set up for this school. Your platform administrator does that.';
}

/** Why the message did not go everywhere it was meant to, or null when it did. */
export function reachNote(reach: CampaignReach): string | null {
  const said: string[] = [];

  if (reach.queued === 0) {
    said.push(reach.inApp > 0 ? 'Delivered in the app only.' : 'Nobody could be reached.');
  }
  said.push(...reach.switchedOff.map(whyNotSent));
  if (reach.missed > 0) {
    said.push(
      `${reach.missed} of ${reach.recipients} could not be reached: no app login, and no email was sent to them.`,
    );
  }
  if (reach.failed > 0) {
    said.push(`${reach.failed} could not be queued. Send the message again to reach them.`);
  }

  return said.length > 0 ? said.join(' ') : null;
}

/** What the sender is told the moment they press Send. */
export function sentSummary(
  sent: { outgoing: number; inApp?: number },
  /** How many the composer expected to reach, where the screen knows. */
  expected?: number,
): string {
  const inApp = sent.inApp ?? 0;
  if (sent.outgoing > 0) {
    return expected === undefined
      ? `${sent.outgoing} on their way.`
      : `On their way to ${sent.outgoing} of ${expected}.`;
  }
  if (inApp > 0) {
    return `Delivered in the app to ${inApp} ${inApp === 1 ? 'person' : 'people'}. Nothing went out by email or phone notification.`;
  }
  return 'Sent, but nobody could be reached. Open the message to see why.';
}
