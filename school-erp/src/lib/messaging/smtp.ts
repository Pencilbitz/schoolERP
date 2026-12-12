import 'server-only';

import { takeSendSlot } from '@/lib/messaging/rate-limit';

import nodemailer, { type Transporter } from 'nodemailer';

import type { ProviderResult } from '@/lib/messaging/kaleyra';

/**
 * A school sending mail through its own account.
 *
 * ── One adapter, five providers ────────────────────────────────────────────
 * The settings screen offers Custom SMTP, SendGrid, Mailgun, Amazon SES and
 * Postmark, and every one of them publishes an SMTP endpoint. They differ in
 * hostname and in what they call the username — not in protocol. So this is one
 * transport rather than five API clients, which is also why a school can point
 * it at a provider nobody here has heard of.
 *
 * ── Why a school's own account matters ─────────────────────────────────────
 * A fee reminder that arrives from this software's domain is a fee reminder a
 * parent reports as spam. It has to come from the school, be signed by the
 * school's DNS, and bounce back to an address the school reads. That is the
 * whole reason this exists, and it is why `from_email` has always been required
 * on the settings screen even when nothing could send.
 *
 * ── Why nothing here throws ────────────────────────────────────────────────
 * Same contract as the Kaleyra adapter: a failed message must not fail the
 * thing it accompanies. The school approved the admission either way, and
 * rolling that back because a mail server was busy is the application choosing
 * the less useful of two truths. Every path returns an outcome and the row in
 * `message_log` is what makes it recoverable.
 */

export interface SmtpCredentials {
  host: string;
  port: number;
  /** Implicit TLS. True for 465; false for 587, which upgrades with STARTTLS. */
  secure: boolean;
  username: string | null;
  password: string;
  fromEmail: string;
  fromName: string;
  /**
   * Where a reply goes, when that is NOT the From address.
   *
   * Null for a school sending through its own mail account: From is already
   * the office address, and naming it twice is noise in the headers.
   *
   * Set when the platform's shared account sends on a school's behalf. There
   * From is `<code>@<platform domain>` — an address the school does not own
   * and nobody reads — and this is the line that makes that acceptable, because
   * it is where the parent's Reply lands. `resolveMailSender` decides both; see
   * the cascade in `lib/messaging/send.ts`.
   */
  replyTo?: string | null;
}

export interface SmtpMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * Files carried in the message itself.
   *
   * Bytes rather than a URL on purpose: a parent should not have to follow a
   * link, and a link expires while the mail in their inbox does not.
   * Nodemailer takes `content` as a Buffer and does the MIME work.
   */
  attachments?: { filename: string; content: Buffer }[];
}

/**
 * Transports are cached per configuration.
 *
 * Nodemailer pools connections, and building a new transport for every message
 * opens a new TCP and TLS handshake each time — which providers rate-limit and
 * which turns a class-wide fee reminder into forty handshakes. The key includes
 * the credentials so a school that rotates its password gets a new transport
 * rather than a stale one that will now be refused.
 */
const transports = new Map<string, Transporter>();

function transportFor(credentials: SmtpCredentials): Transporter {
  const key = [
    credentials.host,
    credentials.port,
    credentials.secure,
    credentials.username,
    credentials.password,
  ].join('|');

  const existing = transports.get(key);
  if (existing) return existing;

  const transport = nodemailer.createTransport({
    host: credentials.host,
    port: credentials.port,
    secure: credentials.secure,
    auth: credentials.username
      ? { user: credentials.username, pass: credentials.password }
      : undefined,
    pool: true,
    maxConnections: 3,
    // A school's mail server having a bad afternoon must not hold a request
    // open until the platform's own timeout kills the page around it.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

  transports.set(key, transport);
  return transport;
}

export async function sendSmtpEmail(
  credentials: SmtpCredentials,
  message: SmtpMessage,
): Promise<ProviderResult> {
  /*
    Keyed by HOST, not by the word "smtp".

    Every school that still holds its own mail row sends through this function,
    and a single shared bucket would make one school's four-hundred-message fee
    run the thing four hundred other schools wait behind — the starvation rule
    the drain is built to avoid, reintroduced one layer down. A per-host key
    means schools on the same server share a budget, which is right, because
    that is what the server is actually limiting.

    No entry in `RATES` for these, so they take the deliberately-slow default.
    That is the correct answer for a limit nobody has looked up, and it is
    generous for SMTP, where each message already pays a TCP, TLS and AUTH round
    trip of its own.
  */
  await takeSendSlot(`smtp:${credentials.host.toLowerCase()}`);

  try {
    const info = await transportFor(credentials).sendMail({
      from: { name: credentials.fromName, address: credentials.fromEmail },
      /**
       * The school's address again, and not redundantly.
       *
       * A provider will not necessarily send as the address you name. Gmail
       * REPLACES the From header with the account that authenticated whenever
       * the address is not a verified "Send mail as" alias — it does not refuse
       * the message, it rewrites it, so the send reports success and the parent
       * sees the platform's address instead of the school's.
       *
       * `Reply-To` is not rewritten. So a school whose provider overrides the
       * sender still gets its replies: the parent sees the wrong name in the
       * From line, presses Reply, and the mail goes to the school office rather
       * than into a mailbox nobody reads. It is a consolation prize rather than
       * a fix — the fix is a verified alias or a provider that authenticates a
       * domain — but it is the difference between a broken reply path and a
       * cosmetic one.
       *
       * ── And when the platform sends on a school's behalf ────────────────
       * `credentials.replyTo` is set, and then this is not a consolation prize
       * at all — it is the design. From is `<code>@<platform domain>`, which
       * authenticates cleanly because the platform owns that domain, and this
       * line carries the school's own office address so the parent's Reply goes
       * where they expect. It is the only way a school with nothing but a
       * gmail.com address can send in bulk and still be answerable: that address
       * CANNOT be the From line — Gmail's own DMARC policy refuses it to every
       * third-party sender — but it can be this one.
       */
      replyTo: {
        name: credentials.fromName,
        address: credentials.replyTo ?? credentials.fromEmail,
      },
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      // Undefined when there are none, which nodemailer treats as absent —
      // an empty array would still build a multipart/mixed envelope for
      // nothing, and some providers score that as suspicious.
      attachments: message.attachments?.length ? message.attachments : undefined,
    });

    // Accepted by the server, which is not the same as delivered — the log
    // column says `sent` for exactly this reason.
    return { ok: true, ref: info.messageId ?? null, error: null };
  } catch (error) {
    return {
      ok: false,
      ref: null,
      // The message a person can act on. Mail servers are unusually good at
      // saying what is wrong — "535 authentication failed", "relay denied" —
      // and passing that through is worth more than any sentence written here.
      error: error instanceof Error ? error.message : 'The mail server refused the message.',
    };
  }
}

/**
 * Prove the configuration before a parent is the one who finds out it is wrong.
 *
 * `verify()` opens the connection and authenticates without sending anything,
 * which is the difference between a settings screen that says "saved" and one
 * that says "this account can send".
 */
export async function verifySmtp(credentials: SmtpCredentials): Promise<ProviderResult> {
  try {
    await transportFor(credentials).verify();
    return { ok: true, ref: null, error: null };
  } catch (error) {
    return {
      ok: false,
      ref: null,
      error: error instanceof Error ? error.message : 'The mail server refused the connection.',
    };
  }
}
