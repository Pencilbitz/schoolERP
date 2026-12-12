/**
 * Why a message did not arrive, sorted into the four answers that matter.
 *
 * ── Why classify at all, when the provider's words are right there ────────
 * Because "550 5.1.1 recipient address rejected: user unknown" and
 * "connect ETIMEDOUT 13.234.5.6:587" are the same colour of red on a screen
 * and demand opposite responses. The first is a wrong address on a family's
 * record and stays broken until somebody fixes it; the second is a network
 * that was down for ninety seconds and has almost certainly fixed itself.
 * A school reading a list of failures cannot act on it until those two are
 * told apart, and the person best placed to tell them apart is not the clerk.
 *
 * ── Why the provider's own text is never thrown away ──────────────────────
 * The classification is a guess made from substrings. It is right often
 * enough to be worth making and wrong often enough that hiding the evidence
 * behind it would be indefensible — so every caller shows the verbatim message
 * underneath. An unrecognised error is `unknown`, which says exactly that
 * rather than inventing a category for it.
 */

export type FailureKind =
  | 'bounced'
  | 'network'
  | 'rejected'
  | 'missing'
  | 'not_configured'
  | 'unknown';

export interface Failure {
  kind: FailureKind;
  /** What happened, in a phrase a clerk can act on. */
  label: string;
  /** What to do about it. Empty when there is nothing useful to say. */
  hint: string;
  tone: 'destructive' | 'warning' | 'muted';
}

/**
 * The statuses that describe what a gateway did.
 *
 * Everything else on `MailRow.status` — `read`, `unread`, `draft`, `queued` —
 * belongs to this application and has no verdict to classify.
 */
const TRANSPORT_OUTCOMES = new Set(['sent', 'failed', 'skipped', 'bounced', 'undelivered']);

/**
 * Refusals precise enough to say exactly what happened and what to do (0633).
 *
 * ── Why these come before the broad kinds below ──────────────────────────
 * The broad kinds were written for mail servers, and the SMS gateway this
 * platform actually sends on fell through them. Spring Edge's "Insufficent
 * Funds" (its spelling) matched none of them and read "Not delivered" with no
 * hint; "Invalid Mobile Numbers" and every operator delivery report
 * ("Spring Edge reported FAILED") did the same. A school was told nothing it
 * could act on for the three failures it actually meets.
 *
 * Each entry is a sentence for a person and an instruction, and the provider's
 * own words still print underneath — the rule in the header of this file.
 * Matched against the ORIGINAL text, case-insensitively, first match wins.
 */
const SPECIFIC: {
  test: RegExp;
  kind: FailureKind;
  label: string;
  hint: string;
  tone?: Failure['tone'];
}[] = [
  {
    test: /invalid template match|template (?:is )?not (?:approved|registered)|no approved template/i,
    kind: 'rejected',
    label: 'The wording is not an approved SMS template',
    hint:
      'Indian mobile networks deliver a business SMS only when its wording matches a DLT ' +
      'template approved for the sender ID it is sent from. This text does not match any of ' +
      'them. Register this wording with the DLT portal and the SMS provider. Until then, send ' +
      'this kind of message by email or in the app.',
  },
  {
    // "Insufficent" is Spring Edge's own spelling, and the reason this rule exists.
    test: /insuff?ic?i?ent (?:funds|balance|credits?)|low balance|no credits? (?:left|remaining)|out of credits?/i,
    kind: 'rejected',
    label: 'The SMS account has no credit left',
    hint:
      'The SMS provider refused it because the account balance is empty. Nothing is wrong ' +
      'with the number. Recharge the SMS account, then send it again. Every SMS fails ' +
      'until you do.',
  },
  {
    test: /invalid api key|inactive account|invalid credentials/i,
    kind: 'rejected',
    label: 'The provider refused the account key',
    hint:
      'The key this platform sends with was not accepted, so every message on this channel ' +
      'fails. Check the account under Master → Integrations.',
  },
  {
    test: /invalid sender id/i,
    kind: 'rejected',
    label: 'The sender ID is not registered',
    hint:
      'The SMS header this school sends from is not registered on the provider account. ' +
      'Clear the school’s own sender ID on its profile to use the platform’s header, or ' +
      'register that header with the provider.',
  },
  {
    test: /promo time exceeded/i,
    kind: 'rejected',
    label: 'Promotional SMS are blocked at night',
    hint: 'Promotional messages can go only between 9 am and 9 pm. Send it again in the morning.',
    tone: 'warning',
  },
  {
    test: /invalid mobile number|invld-num|invalid number/i,
    kind: 'bounced',
    label: 'The mobile number is not valid',
    hint:
      'The number on file cannot be dialled. Check it for a missing or extra digit on the ' +
      'person’s record. Sending again goes to the same wrong number.',
  },
  {
    test: /reported dndnumb|do not disturb|\bdnd\b/i,
    kind: 'bounced',
    label: 'The number is on Do Not Disturb',
    hint:
      'The person has blocked business messages. Only a transactional SMS on an approved ' +
      'template reaches a DND number. Use email or the app to reach them.',
  },
  {
    test: /reported rejectd/i,
    kind: 'rejected',
    label: 'Rejected by the mobile operator',
    hint:
      'The SMS provider accepted it and the operator refused it. This is nearly always DLT: ' +
      'the wording, the sender ID or the company registration does not match what the ' +
      'operator holds. Ask the SMS provider which one.',
  },
  {
    test: /reported expired\b/i,
    kind: 'network',
    label: 'The phone could not be reached',
    hint:
      'The phone was switched off or out of coverage until the operator gave up. The number ' +
      'is fine. Send it again later.',
    tone: 'warning',
  },
  {
    test: /reported (?:failed|undeliv)\b/i,
    kind: 'rejected',
    label: 'Accepted, then not delivered by the operator',
    hint:
      'The SMS provider took the message (and its credits), then the mobile operator said it ' +
      'was not delivered. If only this number fails, the phone may be off or out of coverage. ' +
      'If every SMS fails like this, the operator is refusing the template or sender ID under ' +
      'DLT. The SMS provider’s support can see the operator’s reason.',
  },
  {
    test: /limiting this api key|too many requests|rate limit/i,
    kind: 'network',
    label: 'Sent too fast for the provider',
    hint: 'The provider limits how many messages a minute it accepts. This one was not sent. Send it again.',
    tone: 'warning',
  },
  {
    test: /no sms sender id|have no sender id|sender id yet/i,
    kind: 'not_configured',
    label: 'There is no SMS sender ID',
    hint:
      'Nothing was sent because there is no registered header to send under. The message ' +
      'itself says which screen sets it.',
    tone: 'muted',
  },
  {
    test: /no email address to send as|has not verified the address it sends from/i,
    kind: 'not_configured',
    label: 'The school has no verified sender address',
    hint:
      'Add the school’s email on Settings → School profile and verify it under Settings → ' +
      'Mail sender. Until then no email is sent.',
    tone: 'muted',
  },
  {
    // Amazon SES, word for word: "Email address is not verified. The following
    // identities failed the check in region AP-SOUTH-1: …"
    test: /email address is not verified|identities failed the check/i,
    kind: 'rejected',
    label: 'The email account has not verified this address',
    hint:
      'The email provider refused it because an address in it is not verified on the ' +
      'platform’s mail account. If it names the school’s own address, verify it under ' +
      'Settings → Mail sender. If it names the parent’s address, the mail account is still ' +
      'in test (sandbox) mode and can only write to verified addresses — ask for it to be ' +
      'moved to production.',
  },
  {
    test: /as spam|is suppressed|suppression list/i,
    kind: 'bounced',
    label: 'This address is blocked from our mail',
    hint:
      'An earlier message to it bounced for good or was marked as spam, so nothing more is ' +
      'sent to it. Correct the address on the person’s record.',
  },
  {
    // The second phrase is the older wording, still in rows already logged.
    test: /no app account|not installed the app|no browser or phone has notifications/i,
    kind: 'missing',
    label: 'Notifications not switched on',
    hint:
      'This person has not switched notifications on in any browser or on the app, so there was ' +
      'nowhere to send one. Being signed in is not enough: in Chrome they open Profile, press ' +
      'Switch on and choose Allow. On a phone, they sign in on the app.',
    tone: 'muted',
  },
];

/** Matched against the lowercased provider text, in this order. */
const SIGNS: { kind: FailureKind; patterns: string[] }[] = [
  {
    // Nothing to send to. Not a delivery failure at all — a record-keeping one.
    kind: 'missing',
    patterns: [
      'no mobile number',
      'no phone',
      'no number',
      'no email',
      'no address on file',
      'no device',
      'not registered',
    ],
  },
  {
    // The channel was never switched on. The commonest "failure" in a fresh
    // school, and the only one fixed entirely inside this application.
    kind: 'not_configured',
    patterns: [
      'not switched on',
      'not configured',
      'no provider',
      'disabled',
      'integration',
      'missing credentials',
      'no api key',
    ],
  },
  {
    /*
     * The address was reached and refused it. A bounce.
     *
     * `dnd` belongs here rather than in its own kind: from the school's side
     * it behaves identically — this number will go on refusing until somebody
     * gets consent or finds another one.
     */
    kind: 'bounced',
    patterns: [
      'bounce',
      'user unknown',
      'mailbox unavailable',
      'mailbox not found',
      'does not exist',
      'address rejected',
      'recipient rejected',
      'undeliverable',
      'invalid recipient',
      'unknown recipient',
      'no such user',
      '550',
      '551',
      '553',
      'blocked',
      'blacklist',
      'unsubscribe',
      'opted out',
      'dnd',
      'do not disturb',
    ],
  },
  {
    /*
     * The provider could not be reached at all.
     *
     * The important property of this group: NOTHING is wrong with the address,
     * so the same message to the same person will very likely work on the next
     * attempt. Telling a school to "check the number" here sends them to fix
     * something that was never broken.
     */
    kind: 'network',
    patterns: [
      'etimedout',
      'econnreset',
      'econnrefused',
      'enotfound',
      'eai_again',
      'ehostunreach',
      'enetunreach',
      'epipe',
      'socket hang up',
      'network',
      'timeout',
      'timed out',
      'gateway',
      'unreachable',
      'temporarily unavailable',
      'service unavailable',
      '502',
      '503',
      '504',
      'fetch failed',
      'aborted',
    ],
  },
  {
    // The provider took the request and said no. A configuration or money
    // problem, never a transport one.
    kind: 'rejected',
    patterns: [
      'template',
      'dlt',
      'not approved',
      'unauthor',
      'forbidden',
      'invalid api',
      'authentication',
      'insufficient',
      'balance',
      'credit',
      'quota',
      'limit exceeded',
      'sender id',
      'header',
      '401',
      '403',
      '429',
    ],
  },
];

const DESCRIPTION: Record<FailureKind, { label: string; hint: string; tone: Failure['tone'] }> = {
  bounced: {
    label: 'Bounced — the address refused it',
    hint: 'The number or email exists on the record but will not accept messages. It has to be corrected on the person\'s record, because retrying sends it to the same place.',
    tone: 'destructive',
  },
  network: {
    label: 'Network error — the provider could not be reached',
    hint: 'Nothing is wrong with the address. This one failed in transit and the same message will very likely go through on the next attempt.',
    tone: 'warning',
  },
  rejected: {
    label: 'Refused by the provider',
    hint: 'The gateway accepted the connection and declined the message. This is usually an unregistered template, a sender header it does not hold, or an empty balance. Check the gateway for this school.',
    tone: 'destructive',
  },
  missing: {
    label: 'Nothing to send to',
    hint: 'This person has no number or address on file for this channel, so nothing was attempted.',
    tone: 'muted',
  },
  not_configured: {
    label: 'This channel is not switched on',
    hint: 'No provider is set up for it, so every message on this channel is skipped. Your platform administrator sets it up.',
    tone: 'muted',
  },
  unknown: {
    label: 'Not delivered',
    hint: '',
    tone: 'destructive',
  },
};

/**
 * What went wrong, or null when nothing did.
 *
 * `skipped` with no text is the ordinary "nobody to send to" case and is
 * classified as `missing` rather than left unexplained — a blank cell beside a
 * red count is the thing nobody can act on.
 */
export function classifyFailure(status: string, error: string | null): Failure | null {
  /**
   * Only a transport outcome can have failed.
   *
   * `read`, `unread`, `draft`, `queued` and `pending` are states of a message
   * on this side of the wire, not verdicts from a gateway — and a classifier
   * that treated an unrecognised word as trouble stamped "Not delivered" on a
   * notification the reader was looking at at that moment. Caught on the
   * reading page the first time a notification was opened.
   */
  if (status === 'sent') return null;
  if (!TRANSPORT_OUTCOMES.has(status)) return null;

  const text = (error ?? '').toLowerCase();

  if (!text) {
    const kind: FailureKind = status === 'skipped' ? 'missing' : 'unknown';
    return { kind, ...DESCRIPTION[kind] };
  }

  const specific = SPECIFIC.find((entry) => entry.test.test(error ?? ''));
  if (specific) {
    return {
      kind: specific.kind,
      label: specific.label,
      hint: specific.hint,
      tone: specific.tone ?? DESCRIPTION[specific.kind].tone,
    };
  }

  for (const sign of SIGNS) {
    if (sign.patterns.some((pattern) => text.includes(pattern))) {
      return { kind: sign.kind, ...DESCRIPTION[sign.kind] };
    }
  }

  return { kind: 'unknown', ...DESCRIPTION.unknown };
}
