/**
 * What a school may register with SES as the address its mail comes from.
 *
 * ── Why this is its own module ─────────────────────────────────────────────
 * Two screens ask the same question and neither may import the other. The
 * operator console (`features/platform/integrations/ses-actions.ts`) registers
 * identities on anybody's behalf; the school's own Settings screen registers
 * one for itself. Both need the same answer to "is this a domain, an address,
 * or neither", and a second copy of that answer is how the two screens come to
 * disagree about what is valid.
 *
 * No `server-only`: this is string parsing, and the form needs it to say what
 * is wrong before a round trip.
 *
 * ── Domain or address, and why both ────────────────────────────────────────
 * SES verifies either. They are not equivalent and the difference is worth
 * stating where somebody choosing between them will read it:
 *
 *   A DOMAIN is verified once and then covers every address on it, and SES
 *   DKIM-signs the mail with the school's own DNS. `office@`, `fees@` and
 *   `principal@` all work with no further clicks, and the message authenticates
 *   as the school. This is the better answer whenever the school owns a domain.
 *
 *   An ADDRESS is verified by clicking a link Amazon emails to it. Nothing has
 *   to be published in DNS, which is the whole point: a school whose only
 *   mailbox is `stmarys@gmail.com` can be sending within two minutes. The cost
 *   is that the mail is not DKIM-aligned with `gmail.com` — Google publishes
 *   `p=none`, so it is delivered rather than refused, but it is more likely to
 *   be filtered than mail from a verified domain.
 *
 * ── The one address shape that cannot work ─────────────────────────────────
 * A domain publishing DMARC `p=reject` refuses mail that is not sent by its own
 * servers, and SES is not one of them. `yahoo.com` does exactly this, so a
 * Yahoo address verifies happily at Amazon and is then REFUSED at every
 * recipient — a failure that looks like the platform losing mail. Those domains
 * are named below and turned away at the form rather than at the inbox.
 */

/**
 * Free mailbox providers that publish DMARC `p=reject`.
 *
 * Deliberately a short list of things that are known to be broken, not a guess
 * at every provider: refusing an address wrongly costs a school its sender, and
 * the check that matters — SES's own verification — happens either way. Yahoo
 * runs all of these under one policy.
 */
const REFUSING_DOMAINS = new Set([
  'yahoo.com',
  'yahoo.co.in',
  'yahoo.co.uk',
  'ymail.com',
  'rocketmail.com',
  'aol.com',
]);

/**
 * Providers where an address works but a verified domain would work better.
 *
 * Not an error. The school is told once, on the screen, and allowed to proceed
 * — this is the case the whole address-identity path exists to serve.
 */
const SHARED_MAILBOX_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'rediffmail.com',
  'protonmail.com',
  'zoho.com',
]);

export type IdentityKind = 'domain' | 'email';

export interface ParsedIdentity {
  /** Lower-cased and trimmed — the form SES and `mail_identities` both hold. */
  value: string;
  kind: IdentityKind;
  /** The domain part, for either kind. What DMARC is judged on. */
  domain: string;
  /**
   * A sentence to show beside the field when the identity will work but a
   * better option exists. Null when there is nothing worth saying.
   */
  advisory: string | null;
}

const DOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
// Deliberately loose on the local part: RFC 5322 permits more than anybody
// expects, and SES is the authority on whether an address exists. This rejects
// the shapes that are certainly wrong, not the ones that are merely unusual.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

export interface IdentityProblem {
  ok: false;
  error: string;
}

export type IdentityResult = ({ ok: true } & ParsedIdentity) | IdentityProblem;

/**
 * Read what the school typed, or say precisely what is wrong with it.
 *
 * Accepts `mail.example.com`, `office@example.com` and `@example.com` — the
 * last because somebody entering a domain often reaches for the `@` first.
 */
export function parseIdentity(raw: string): IdentityResult {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === '') {
    return { ok: false, error: 'Enter the address this school sends mail from.' };
  }

  if (/^https?:\/\//.test(trimmed)) {
    return {
      ok: false,
      error: 'That is a web address. Enter an email address, or the domain on its own.',
    };
  }

  // A leading '@' means a domain was intended: '@example.com'.
  const bare = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;

  if (!bare.includes('@')) {
    if (!DOMAIN_PATTERN.test(bare)) {
      return {
        ok: false,
        error: 'That is not a domain. Enter it bare — example.com — with no @ and no https.',
      };
    }
    return { ok: true, value: bare, kind: 'domain', domain: bare, advisory: null };
  }

  if (!EMAIL_PATTERN.test(bare)) {
    return { ok: false, error: 'That is not an email address.' };
  }

  const domain = bare.slice(bare.lastIndexOf('@') + 1);
  if (!DOMAIN_PATTERN.test(domain)) {
    return { ok: false, error: `"${domain}" is not a valid domain.` };
  }

  if (REFUSING_DOMAINS.has(domain)) {
    return {
      ok: false,
      error:
        `${domain} refuses mail sent on its behalf by anyone else (DMARC p=reject), so a message ` +
        'from this address would be rejected by the parents receiving it — not by us. Use the ' +
        "school's own domain, or a different mailbox.",
    };
  }

  return {
    ok: true,
    value: bare,
    kind: 'email',
    domain,
    advisory: SHARED_MAILBOX_DOMAINS.has(domain)
      ? `This will work, and mail will arrive from ${bare}. A domain the school owns would be ` +
        `signed as the school and less likely to be filtered — ${domain} cannot be, because the ` +
        'school does not control its DNS.'
      : `This verifies one address. If the school owns ${domain}, registering the domain instead ` +
        'covers every address on it and signs the mail as the school.',
  };
}
