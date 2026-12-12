import 'server-only';

import MailComposer from 'nodemailer/lib/mail-composer/index.js';

import type { ProviderResult } from '@/lib/messaging/kaleyra';
import { signV4, type SignedRequest } from '@/lib/messaging/sigv4';
import { takeSendSlot } from '@/lib/messaging/rate-limit';

/**
 * Amazon SES, spoken over HTTPS rather than SMTP.
 *
 * ── Why not the SMTP endpoint, which already worked ────────────────────────
 * It did, and `lib/messaging/smtp.ts` still speaks it — SES publishes an SMTP
 * host and the settings screen has offered it as a provider since the adapter
 * was written. The reason not to use it at this scale is where this code runs.
 *
 * Every send happens inside a Vercel function that is created for one request
 * and destroyed after it. Nodemailer's connection pool — the thing that makes
 * SMTP cheap — lives in the process, so a pool that never sees a second message
 * is not a pool. Each mail therefore pays a TCP handshake, a TLS handshake, a
 * STARTTLS upgrade and an AUTH round trip before a single byte of the message
 * moves, against a host in another region. That is four round trips to send one
 * email, and at 500k a day it is the difference between a campaign that
 * finishes and one that times out.
 *
 * This is one signed POST. No connection state, nothing to keep warm, and
 * nothing that behaves differently on a cold start than on a warm one.
 *
 * ── Why the AWS SDK is not a dependency ────────────────────────────────────
 * `@aws-sdk/client-sesv2` is some megabytes of client for four calls, and it
 * would be the second thing in this repository that knows how to talk to a
 * cloud provider. SigV4 is a hash chain over a canonical string; it is written
 * out below in full, once, and the four callers share it.
 *
 * ── Why nothing here throws ────────────────────────────────────────────────
 * Same contract as every other adapter in this directory: a failed message must
 * not fail the thing it accompanies. Every path returns an outcome and the row
 * in `message_log` is what makes it recoverable.
 */

export interface SesCredentials {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /**
   * The SES configuration set to stamp on every message, if the account has
   * one. This is what makes bounces and complaints reportable later; SES
   * accepts the header and does nothing with it until an event destination
   * exists, so it is safe to set before anything consumes it.
   */
  configurationSet?: string | null;
}

/** Fifteen seconds. A slow API call must not hold a page open behind it. */
const TIMEOUT_MS = 15_000;

/** The AWS service name, which is one link in the signing key derivation. */
const SERVICE = 'ses';

/* -------------------------------------------------------------------------- */
/* Signature Version 4                                                        */
/* -------------------------------------------------------------------------- */

function sign(
  credentials: SesCredentials,
  method: SignedRequest['method'],
  path: string,
  body: string,
  now: Date,
): SignedRequest {
  return signV4({
    accessKeyId: credentials.accessKeyId,
    secretAccessKey: credentials.secretAccessKey,
    region: credentials.region,
    service: SERVICE,
    host: `email.${credentials.region}.amazonaws.com`,
    method,
    path,
    body,
    now,
  });
}

/* -------------------------------------------------------------------------- */
/* The call                                                                   */
/* -------------------------------------------------------------------------- */

interface SesResponse {
  ok: boolean;
  status: number;
  /** Parsed JSON when the body was JSON, which it is not on a 502 from a proxy. */
  json: Record<string, unknown> | null;
  raw: string;
  /**
   * `x-amzn-errortype`, which is where SES v2 names the exception.
   *
   * Not a duplicate of anything in `json`. AWS documents an error body carrying
   * `__type`, and SES v2 does not send one — a duplicate identity answers
   * `400` with the body `{"message":"Email identity x already exist."}` and
   * nothing else. The class of the failure is in this HEADER alone, so code
   * that has to tell one 400 from another (see `createSesIdentity`) cannot get
   * there by reading the body, and matching on the English sentence would break
   * the first time Amazon reworded it.
   */
  errorType: string | null;
  /** A sentence for a person, already worked out. Null when `ok`. */
  error: string | null;
}

/**
 * SES's own words, rather than a sentence written here.
 *
 * An API that answers `Email address is not verified. The following identities
 * failed the check in region AP-SOUTH-1: office@greenwood.demo` has said
 * something worth putting in front of the operator verbatim. Replacing that
 * with "the email could not be sent" is how a five-second fix becomes an
 * afternoon.
 */
function describe(status: number, json: Record<string, unknown> | null, raw: string): string {
  const message = typeof json?.message === 'string' ? json.message : null;
  const legacy = typeof json?.Message === 'string' ? json.Message : null;
  const said = message ?? legacy ?? raw.slice(0, 300);

  if (status === 403) {
    return `SES refused the credentials (403). ${said}`;
  }
  if (status === 404) {
    return `SES has no such identity or endpoint (404). ${said}`;
  }
  if (status === 429) {
    return `SES is throttling this account (429) — the send rate or the daily quota is spent. ${said}`;
  }
  return said || `SES answered ${status} with no explanation.`;
}

async function call(
  credentials: SesCredentials,
  method: SignedRequest['method'],
  path: string,
  body: unknown,
): Promise<SesResponse> {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const request = sign(credentials, method, path, payload, new Date());

  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: payload === '' ? undefined : payload,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    // Text first. An error from AWS is as likely to be XML from the edge as it
    // is to be the JSON the documentation promises, and `response.json()` on
    // that throws away the only clue in the message.
    const raw = await response.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    } catch {
      json = null;
    }

    return {
      ok: response.ok,
      status: response.status,
      json,
      raw,
      errorType: response.headers.get('x-amzn-errortype'),
      error: response.ok ? null : describe(response.status, json, raw),
    };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    return {
      ok: false,
      status: 0,
      json: null,
      raw: '',
      errorType: null,
      error: timedOut
        ? `SES did not answer within ${TIMEOUT_MS / 1000} seconds.`
        : error instanceof Error
          ? error.message
          : 'SES could not be reached.',
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Sending                                                                    */
/* -------------------------------------------------------------------------- */

export interface SesMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  fromEmail: string;
  fromName: string;
  /**
   * Where a parent's reply goes.
   *
   * Separate from the sender on purpose, and the whole reason the platform can
   * send for a school that owns no domain: the message leaves from an address
   * SES has verified, and the reply lands in the school office. See
   * `resolveMailSender` in `lib/messaging/send.ts`.
   */
  replyTo?: string | null;
  attachments?: { filename: string; content: Buffer }[];
  /**
   * Stamped onto the message, and echoed back on every delivery event.
   *
   * This is how a bounce that arrives an hour later is attributed to the school
   * that sent it. The alternative — looking the MessageId up in `message_log` —
   * is a search of a table partitioned by month, so it fans out across every
   * partition unless it is bounded by time. One tag removes that entirely.
   *
   * SES restricts tag names and values to letters, digits, `-` and `_`, which a
   * school code satisfies and almost nothing else here does. Anything outside
   * that set is dropped rather than sent, because SES rejects the WHOLE message
   * for one bad tag character — losing a bounce attribution is a cost worth
   * paying, losing the message is not.
   */
  tags?: Record<string, string>;
}

/** SES rejects the entire send for one illegal tag character. Drop, don't send. */
function cleanTags(tags: Record<string, string> | undefined): { Name: string; Value: string }[] {
  if (!tags) return [];
  const legal = /^[A-Za-z0-9_-]{1,256}$/;
  return Object.entries(tags)
    .filter(([name, value]) => legal.test(name) && legal.test(value))
    .map(([Name, Value]) => ({ Name, Value }));
}

/**
 * The message as bytes.
 *
 * SES v2 will take a subject and two bodies and build the MIME itself, but it
 * will not do that AND carry an attachment — those are two different shapes of
 * request. Rather than branch, everything goes out as raw MIME built by the
 * library already in this project, which means an SES message and an SMTP
 * message are byte-for-byte the same envelope. A school moved from one to the
 * other sees no change in what arrives.
 */
async function compose(message: SesMessage): Promise<Buffer> {
  return new MailComposer({
    from: { name: message.fromName, address: message.fromEmail },
    replyTo: message.replyTo
      ? { name: message.fromName, address: message.replyTo }
      : { name: message.fromName, address: message.fromEmail },
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
    attachments: message.attachments?.length ? message.attachments : undefined,
  })
    .compile()
    .build();
}

export async function sendSesEmail(
  credentials: SesCredentials,
  message: SesMessage,
): Promise<ProviderResult> {
  let raw: Buffer;
  try {
    raw = await compose(message);
  } catch (error) {
    return {
      ok: false,
      ref: null,
      error: error instanceof Error ? error.message : 'The message could not be assembled.',
    };
  }

  const tags = cleanTags(message.tags);

  /*
    SES starts a new account at about fourteen messages a second and answers 429
    above it. The drain can have forty-eight in flight, so without this the
    first bulk run would spend its attempts discovering the throttle — and a 429
    reaches `message_log` as a failed message, which the outbox then retries,
    making an overloaded account busier.

    Only the SEND is gated. The identity and account reads above it are console
    operations, one at a time, and the quota they ask about is a sending quota.
  */
  await takeSendSlot('ses_api');

  const response = await call(credentials, 'POST', '/v2/email/outbound-emails', {
    Content: { Raw: { Data: raw.toString('base64') } },
    ...(credentials.configurationSet
      ? { ConfigurationSetName: credentials.configurationSet }
      : {}),
    ...(tags.length > 0 ? { EmailTags: tags } : {}),
  });

  if (!response.ok) return { ok: false, ref: null, error: response.error };

  // Accepted by SES, which is not the same as delivered — the log column says
  // `sent` for exactly this reason, and the MessageId is the thread back to a
  // bounce notification if one ever arrives.
  const ref = typeof response.json?.MessageId === 'string' ? response.json.MessageId : null;
  return { ok: true, ref, error: null };
}

/* -------------------------------------------------------------------------- */
/* Identities                                                                 */
/* -------------------------------------------------------------------------- */

export interface SesIdentity {
  identity: string;
  /** Whether SES will accept mail claiming to come from this identity. */
  verified: boolean;
  /** The CNAMEs to publish. Empty once DKIM has been confirmed, or on failure. */
  dkimTokens: string[];
  /** SES's own word for where DKIM stands: PENDING, SUCCESS, FAILED, … */
  dkimStatus: string | null;
  /**
   * The configuration set SES applies to this identity's mail by DEFAULT.
   *
   * Not the same thing as the set named in a send request, and the reason this
   * is read at all: on 2026-09-24 every message failed with `No active S/MIME
   * certificate is associated with the sending identity` while
   * `platform_integrations.config.configuration_set` was null, so nothing in
   * this codebase believed a configuration set was involved. It was — attached
   * here, on the identity, where SES applies it whether the request mentions it
   * or not. A set is only harmless if you have looked at the one actually in
   * force.
   */
  configurationSetName: string | null;
}

function readIdentity(identity: string, json: Record<string, unknown> | null): SesIdentity {
  const dkim = (json?.DkimAttributes ?? {}) as Record<string, unknown>;
  return {
    identity,
    verified: json?.VerifiedForSendingStatus === true,
    dkimTokens: Array.isArray(dkim.Tokens) ? (dkim.Tokens as string[]) : [],
    dkimStatus: typeof dkim.Status === 'string' ? dkim.Status : null,
    configurationSetName:
      typeof json?.ConfigurationSetName === 'string' && json.ConfigurationSetName !== ''
        ? json.ConfigurationSetName
        : null,
  };
}

/**
 * Register a domain and get back the records to publish.
 *
 * Idempotent from the caller's side: SES answers `AlreadyExistsException` for a
 * domain it already holds, which is not a failure worth showing anybody — the
 * identity is then read back so the screen always ends up holding the current
 * tokens rather than an error about having asked twice.
 */
export async function createSesIdentity(
  credentials: SesCredentials,
  identity: string,
): Promise<{ ok: boolean; identity: SesIdentity | null; error: string | null }> {
  const response = await call(credentials, 'POST', '/v2/email/identities', {
    EmailIdentity: identity,
    DkimSigningAttributes: { NextSigningKeyLength: 'RSA_2048_BIT' },
  });

  /*
    A domain that already exists at Amazon is a SUCCESS here, not a failure.

    Registering is how this product adopts an identity — the row in
    `mail_identities` is what `resolveMailSender` reads, and an identity AWS
    holds but this database does not is one no school can send from. That is the
    ordinary case whenever somebody has verified the domain in the SES console
    first, which is exactly what a person does while they are waiting on the
    production-access ticket. Refusing it left `schoolradar.in` verified at
    Amazon, unrecorded here, and unreachable through any screen.

    The class of the failure is in the `x-amzn-errortype` HEADER. SES v2 sends
    no `__type` in the body — the whole body is
    `{"message":"Email identity schoolradar.in already exist."}`, whose English
    does not contain the token `AlreadyExists` at all, so the previous body-only
    match could never have fired. `raw` and `__type` are still consulted in case
    another endpoint or a future API version does put it there.
  */
  const exists =
    response.status === 400 &&
    /AlreadyExists/i.test(
      `${response.errorType ?? ''}${response.json?.__type ?? ''}${response.raw}`,
    );

  if (!response.ok && !exists) {
    return { ok: false, identity: null, error: response.error };
  }

  return getSesIdentity(credentials, identity);
}

export async function getSesIdentity(
  credentials: SesCredentials,
  identity: string,
): Promise<{ ok: boolean; identity: SesIdentity | null; error: string | null }> {
  const response = await call(
    credentials,
    'GET',
    `/v2/email/identities/${encodeURIComponent(identity)}`,
    undefined,
  );

  if (!response.ok) return { ok: false, identity: null, error: response.error };
  return { ok: true, identity: readIdentity(identity, response.json), error: null };
}

/**
 * Every identity the SES account holds, whether this database records it or not.
 *
 * `mail_identities` is this product's own register and it drifts: an identity
 * verified in the AWS console is real, sends mail, and appears in no row here.
 * Anything auditing what the account can actually do has to ask AWS.
 */
export async function listSesIdentities(
  credentials: SesCredentials,
): Promise<{ ok: boolean; identities: string[]; error: string | null }> {
  const response = await call(credentials, 'GET', '/v2/email/identities', undefined);
  if (!response.ok) return { ok: false, identities: [], error: response.error };

  const rows = Array.isArray(response.json?.EmailIdentities)
    ? (response.json.EmailIdentities as Record<string, unknown>[])
    : [];
  return {
    ok: true,
    identities: rows
      .map((row) => (typeof row.IdentityName === 'string' ? row.IdentityName : null))
      .filter((name): name is string => name !== null),
    error: null,
  };
}

/* -------------------------------------------------------------------------- */
/* Configuration sets                                                        */
/* -------------------------------------------------------------------------- */

export interface SesConfigurationSet {
  name: string;
  /**
   * S/MIME signing is demanded for messages sent through this set.
   *
   * SES will then refuse EVERY message from an identity that has no certificate
   * associated in ACM — `MessageRejected: No active S/MIME certificate is
   * associated with the sending identity` — which names a missing certificate
   * and not the configuration set that asked for one. This flag is the only
   * cheap way to see the real cause.
   */
  smimeSigningRequired: boolean;
  /**
   * The dedicated IP pool messages leave from, if any.
   *
   * A pool with no addresses in it refuses every send with a 404 reading `IP
   * Pool is not valid or no available IPs found in the pool` — which likewise
   * reads as a missing identity. Same trap, different field.
   */
  sendingPoolName: string | null;
  /** False switches off sending for this set alone, account quota untouched. */
  sendingEnabled: boolean;
}

/** One configuration set as SES holds it. */
export async function getSesConfigurationSet(
  credentials: SesCredentials,
  name: string,
): Promise<{ ok: boolean; set: SesConfigurationSet | null; error: string | null }> {
  const response = await call(
    credentials,
    'GET',
    `/v2/email/configuration-sets/${encodeURIComponent(name)}`,
    undefined,
  );
  if (!response.ok) return { ok: false, set: null, error: response.error };

  const json = response.json ?? {};
  const security = (json.MessageSecurityOptions ?? {}) as Record<string, unknown>;
  const scheme = (security.SigningScheme ?? {}) as Record<string, unknown>;
  const delivery = (json.DeliveryOptions ?? {}) as Record<string, unknown>;
  const sending = (json.SendingOptions ?? {}) as Record<string, unknown>;

  return {
    ok: true,
    set: {
      name,
      // `SigningScheme` is a union: `DefaultScheme` means "add no signature",
      // `SmimeScheme` means "sign, and refuse the message if you cannot".
      smimeSigningRequired:
        scheme.SmimeScheme !== undefined && scheme.SmimeScheme !== null,
      sendingPoolName:
        typeof delivery.SendingPoolName === 'string' && delivery.SendingPoolName !== ''
          ? delivery.SendingPoolName
          : null,
      // Absent means enabled — SES omits the object rather than saying true.
      sendingEnabled: sending.SendingEnabled !== false,
    },
    error: null,
  };
}

/* -------------------------------------------------------------------------- */
/* The account                                                                */
/* -------------------------------------------------------------------------- */

export interface SesAccount {
  /** False while the account is sandboxed: 200 a day, verified recipients only. */
  productionAccess: boolean;
  /** HEALTHY, or PROBATION / SHUTDOWN once bounces have been noticed. */
  enforcementStatus: string | null;
  max24Hour: number;
  sentLast24Hours: number;
  /** Messages per second. The number a bulk send has to stay under. */
  maxSendRate: number;
  sendingEnabled: boolean;

  /*
    What AWS is actually judging when it decides production access.

    These three are STORED FIELDS on the account, written by
    `PutAccountDetails` — which is what the console's request form calls — and
    they are not the same thing as the correspondence on the support case. A
    request refused on 2026-09-18 was judged on `WebsiteURL` of
    `https://example.com` and a `UseCaseDescription` of the single word
    "probe", left there while somebody was feeling the API out. The careful
    paragraphs typed into the case afterwards never replaced them, nothing on
    any screen showed them, and the refusal looked unexplained for a day.

    Read them before filing anything, and read them again before believing a
    refusal was unfair.
  */

  /** PENDING / GRANTED / DENIED / FAILED, and the case to reply to. */
  reviewStatus: string | null;
  reviewCaseId: string | null;
  /** The site the reviewer opens. A placeholder here is a refusal. */
  websiteUrl: string | null;
  /** The description the reviewer reads. Not the case correspondence. */
  useCaseDescription: string | null;
}

/**
 * What the account will actually let through today.
 *
 * Read by the console rather than by the sender. A quota check before every
 * message would double the API calls to save nothing — SES refuses the send
 * itself when the quota is spent, and says so in a sentence. What this is for
 * is the screen that answers "are we about to hit the ceiling", which is the
 * question the shared Gmail account could never be asked.
 */
export async function getSesAccount(
  credentials: SesCredentials,
): Promise<{ ok: boolean; account: SesAccount | null; error: string | null }> {
  const response = await call(credentials, 'GET', '/v2/email/account', undefined);
  if (!response.ok) return { ok: false, account: null, error: response.error };

  const quota = (response.json?.SendQuota ?? {}) as Record<string, unknown>;
  const details = (response.json?.Details ?? {}) as Record<string, unknown>;
  const review = (details.ReviewDetails ?? {}) as Record<string, unknown>;
  const str = (value: unknown) => (typeof value === 'string' && value ? value : null);

  return {
    ok: true,
    account: {
      productionAccess: response.json?.ProductionAccessEnabled === true,
      enforcementStatus:
        typeof response.json?.EnforcementStatus === 'string'
          ? response.json.EnforcementStatus
          : null,
      max24Hour: Number(quota.Max24HourSend ?? 0),
      sentLast24Hours: Number(quota.SentLast24Hours ?? 0),
      maxSendRate: Number(quota.MaxSendRate ?? 0),
      sendingEnabled: response.json?.SendingEnabled !== false,
      reviewStatus: str(review.Status),
      reviewCaseId: str(review.CaseId),
      websiteUrl: str(details.WebsiteURL),
      useCaseDescription: str(details.UseCaseDescription),
    },
    error: null,
  };
}

/**
 * Prove the credentials before a parent is the one who finds out they are wrong.
 *
 * The same job `verifySmtp` does for a mail server, and deliberately the same
 * shape: a read that costs nothing and authenticates for real. `GetAccount` is
 * the cheapest signed call SES has, so a 403 here means the key, and a 200 here
 * means every other failure is about an identity rather than about the account.
 */
export async function verifySes(credentials: SesCredentials): Promise<ProviderResult> {
  const { ok, account, error } = await getSesAccount(credentials);
  if (!ok) return { ok: false, ref: null, error };

  if (account && !account.sendingEnabled) {
    return {
      ok: false,
      ref: null,
      error: 'The credentials work, but AWS has paused sending on this SES account.',
    };
  }

  return { ok: true, ref: null, error: null };
}
