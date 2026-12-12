import { NextResponse } from 'next/server';

import {
  certificateUrlOf,
  isAwsCertificateUrl,
  isAwsSubscribeUrl,
  verifySnsSignature,
  type SnsEnvelope,
} from '@/lib/messaging/sns';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Where Amazon says a message did not arrive.
 *
 * ── Why this endpoint decides whether the platform can send at all ─────────
 * AWS does not gently degrade an SES account with a bad reputation. Above
 * roughly 5% bounces it puts the account under review; above that it suspends
 * it. Complaints have the same shape with a 0.1% ceiling. Both are rolling
 * rates over recent sending, shared by every school on the account.
 *
 * The addresses this platform will send to are the ones a clerk typed off a
 * paper admission form, some of them years old, at a target of 25 million. The
 * first bulk run will bounce hard. What decides whether that ends the platform
 * is not the bounce — it is whether the next run repeats it. This is the thing
 * that stops it repeating.
 *
 * ── Why there is no secret in the URL ──────────────────────────────────────
 * Because AWS will not send one. SNS has no shared secret, no bearer token and
 * no session; it signs the body with an RSA key and publishes the certificate.
 * So the signature IS the authentication, and `lib/messaging/sns.ts` is the
 * whole security boundary — see the tests, particularly the ones about the
 * certificate URL, which is a field in the caller's own JSON.
 *
 * An unverified version of this endpoint would be a denial of service with a
 * POST: forge a bounce for a head teacher's address and that school silently
 * loses the ability to reach them, with nothing looking broken anywhere.
 *
 * ── Status codes are instructions to SNS ───────────────────────────────────
 * Same contract as the payment webhook next door. SNS retries on anything that
 * is not a 2xx, with backoff, and eventually gives up on an endpoint that keeps
 * failing — so:
 *
 *   200  understood, including for events we deliberately ignore
 *   403  the signature did not verify. Retrying will not help.
 *   500  we failed to record something we should have. Please send it again.
 *
 * Returning 200 on a write failure is how a bounce is forgotten and sent to a
 * second time.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Certificates are immutable at their URL, and re-fetching one per event is a
 * round trip AWS does not expect. Per process, which is as long as anything
 * here lives.
 */
const certificates = new Map<string, string>();

async function certificateFor(url: string): Promise<string | null> {
  const cached = certificates.get(url);
  if (cached) return cached;

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return null;
    const pem = await response.text();
    if (!pem.includes('BEGIN CERTIFICATE')) return null;
    certificates.set(url, pem);
    return pem;
  } catch {
    return null;
  }
}

interface SesRecipient {
  emailAddress?: string;
  diagnosticCode?: string;
  status?: string;
}

interface SesNotification {
  notificationType?: string;
  eventType?: string;
  mail?: {
    messageId?: string;
    timestamp?: string;
    tags?: Record<string, string[]>;
    destination?: string[];
  };
  bounce?: {
    bounceType?: string;
    bounceSubType?: string;
    bouncedRecipients?: SesRecipient[];
    timestamp?: string;
  };
  complaint?: {
    complainedRecipients?: SesRecipient[];
    complaintFeedbackType?: string;
    timestamp?: string;
  };
  delivery?: { recipients?: string[]; timestamp?: string };
}

/**
 * Which school this event belongs to, or nothing.
 *
 * ── Why the tag is tried before the message id ─────────────────────────────
 * `sendSesEmail` stamps the school's code on every message as an SES tag, and
 * SES echoes tags back on every event from a configuration set. That is one
 * indexed lookup on `schools.code`.
 *
 * The fallback is a search of `message_log` for the MessageId — which since
 * 0424 is PARTITIONED BY MONTH, so a lookup with no time bound fans out across
 * every partition there is. It is bounded to 30 days here for that reason: a
 * bounce arrives within minutes and a complaint within days, so a notification
 * older than a month is not one worth scanning a year of mail for.
 *
 * ── Why null is an acceptable answer ───────────────────────────────────────
 * An event attributed to the WRONG school is worse than one attributed to none.
 * It puts another tenant's reputation on this school's screen, and the hard
 * bounce it produces is platform-wide anyway — so the suppression still
 * happens, and only the per-school count loses a row.
 */
async function schoolFor(notification: SesNotification): Promise<string | null> {
  const supabase = createAdminClient();

  const tagged = notification.mail?.tags?.school?.[0];
  if (tagged) {
    const { data } = await supabase
      .from('schools')
      .select('id')
      .eq('code', tagged.toUpperCase())
      .maybeSingle();
    if (data) return data.id;
  }

  const messageId = notification.mail?.messageId;
  if (!messageId) return null;

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data } = await supabase
    .from('message_log')
    .select('school_id')
    .eq('provider_ref', messageId)
    .gte('created_at', since)
    .limit(1)
    .maybeSingle();

  return data?.school_id ?? null;
}

function firstSentence(recipient: SesRecipient | undefined): string | null {
  const said = recipient?.diagnosticCode ?? recipient?.status ?? null;
  return said ? said.slice(0, 500) : null;
}

/**
 * Record what happened, and stop sending where that is the right answer.
 *
 * ── The one rule ───────────────────────────────────────────────────────────
 * `Permanent` bounces and complaints suppress. `Transient` ones do not. A full
 * mailbox, a greylisting server or a DNS blip is a fact about a MOMENT, and a
 * parent who was away with a full inbox has not stopped being a parent.
 * Suppressing on a transient bounce would quietly disconnect families over a
 * bad afternoon at their mail provider.
 */
async function record(notification: SesNotification): Promise<{ ok: boolean; kind: string }> {
  const supabase = createAdminClient();
  const schoolId = await schoolFor(notification);
  const messageRef = notification.mail?.messageId ?? null;

  // SNS-to-SES notifications use `notificationType`; configuration-set event
  // destinations use `eventType`. Same payload, two spellings of the same
  // field, and reading only one of them silently ignores half the feeds.
  const kind = (notification.notificationType ?? notification.eventType ?? '').toLowerCase();

  if (kind === 'bounce') {
    const bounce = notification.bounce;
    const permanent = bounce?.bounceType === 'Permanent';
    const occurredAt = bounce?.timestamp ?? notification.mail?.timestamp ?? null;
    const recipients = bounce?.bouncedRecipients ?? [];

    if (recipients.length > 0) {
      const { error } = await supabase.from('mail_events').insert(
        recipients.map((recipient) => ({
          school_id: schoolId,
          message_ref: messageRef,
          event_type: 'bounce' as const,
          bounce_type: bounce?.bounceType ?? null,
          bounce_sub: bounce?.bounceSubType ?? null,
          address: recipient.emailAddress ?? null,
          detail: firstSentence(recipient),
          ...(occurredAt ? { occurred_at: occurredAt } : {}),
        })),
      );
      if (error) return { ok: false, kind: 'bounce' };
    }

    if (permanent) {
      // Concurrent rather than a loop: one bounce notification can name fifty
      // recipients, and this runs inside a request SNS is timing.
      const results = await Promise.all(
        recipients
          .map((recipient) => recipient.emailAddress)
          .filter((address): address is string => Boolean(address))
          .map((address) =>
            supabase.rpc('suppress_mail_address', {
              p_address: address,
              p_reason: 'hard_bounce',
              p_school: null,
              p_detail: bounce?.bounceSubType ?? null,
            }),
          ),
      );
      if (results.some((result) => result.error)) return { ok: false, kind: 'bounce' };
    }

    return { ok: true, kind: permanent ? 'hard bounce' : 'soft bounce' };
  }

  if (kind === 'complaint') {
    const complaint = notification.complaint;
    const occurredAt = complaint?.timestamp ?? notification.mail?.timestamp ?? null;
    const recipients = complaint?.complainedRecipients ?? [];

    if (recipients.length > 0) {
      const { error } = await supabase.from('mail_events').insert(
        recipients.map((recipient) => ({
          school_id: schoolId,
          message_ref: messageRef,
          event_type: 'complaint' as const,
          address: recipient.emailAddress ?? null,
          detail: complaint?.complaintFeedbackType ?? null,
          ...(occurredAt ? { occurred_at: occurredAt } : {}),
        })),
      );
      if (error) return { ok: false, kind: 'complaint' };
    }

    const results = await Promise.all(
      recipients
        .map((recipient) => recipient.emailAddress)
        .filter((address): address is string => Boolean(address))
        .map((address) =>
          supabase.rpc('suppress_mail_address', {
            p_address: address,
            p_reason: 'complaint',
            // Scoped. A parent with children at two schools who reports one has
            // said nothing about the other — see 0427.
            p_school: schoolId,
            p_detail: complaint?.complaintFeedbackType ?? null,
          }),
        ),
    );
    if (results.some((result) => result.error)) return { ok: false, kind: 'complaint' };

    return { ok: true, kind: 'complaint' };
  }

  if (kind === 'delivery') {
    const occurredAt = notification.delivery?.timestamp ?? notification.mail?.timestamp ?? null;
    const recipients = notification.delivery?.recipients ?? [];

    const { error } = await supabase.from('mail_events').insert(
      (recipients.length > 0 ? recipients : [null]).map((address) => ({
        school_id: schoolId,
        message_ref: messageRef,
        event_type: 'delivery' as const,
        address,
        ...(occurredAt ? { occurred_at: occurredAt } : {}),
      })),
    );
    if (error) return { ok: false, kind: 'delivery' };
    return { ok: true, kind: 'delivery' };
  }

  // Opens, clicks, rejects, sends — recorded so a rate denominator can grow
  // later without another migration, and so an unexpected type is visible
  // rather than dropped.
  const { error } = await supabase.from('mail_events').insert({
    school_id: schoolId,
    message_ref: messageRef,
    event_type: kind === 'reject' ? ('reject' as const) : ('other' as const),
    detail: kind || 'unknown',
  });
  if (error) return { ok: false, kind: 'other' };
  return { ok: true, kind: kind || 'other' };
}

export async function POST(request: Request) {
  const raw = await request.text();

  let envelope: SnsEnvelope;
  try {
    envelope = JSON.parse(raw) as SnsEnvelope;
  } catch {
    return NextResponse.json({ error: 'unreadable' }, { status: 400 });
  }

  /* ---- 1. Is this really from AWS -------------------------------------- */

  const certificateUrl = certificateUrlOf(envelope);
  if (!certificateUrl || !isAwsCertificateUrl(certificateUrl)) {
    console.error('[ses-events] refused: certificate URL is not AWS:', certificateUrl);
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const pem = await certificateFor(certificateUrl);
  if (!pem) {
    // Could not FETCH the certificate — which is about the network, not about
    // the caller. 500 so SNS tries again rather than giving up on us.
    console.error('[ses-events] could not fetch signing certificate');
    return NextResponse.json({ error: 'certificate unavailable' }, { status: 500 });
  }

  if (!verifySnsSignature(envelope, pem)) {
    console.error('[ses-events] refused: signature did not verify');
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  /* ---- 2. Subscription handshake --------------------------------------- */

  if (envelope.Type === 'SubscriptionConfirmation') {
    /*
      Confirming means making a GET from this server to a URL that arrived in
      the request body — a server-side request forgery primitive unless the
      host is pinned, and one that runs inside the deployment's own network
      where `169.254.169.254` answers. Verified above AND pinned here: the
      signature proves AWS sent the envelope, this proves the URL inside it
      points back at AWS.
    */
    if (!envelope.SubscribeURL || !isAwsSubscribeUrl(envelope.SubscribeURL)) {
      console.error('[ses-events] refused: SubscribeURL is not an AWS endpoint');
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }

    try {
      await fetch(envelope.SubscribeURL, { signal: AbortSignal.timeout(10_000) });
    } catch {
      return NextResponse.json({ error: 'confirmation failed' }, { status: 500 });
    }

    console.log('[ses-events] subscription confirmed for', envelope.TopicArn);
    return NextResponse.json({ ok: true, outcome: 'subscribed' });
  }

  if (envelope.Type !== 'Notification') {
    return NextResponse.json({ ok: true, outcome: 'ignored' });
  }

  /* ---- 3. The event ----------------------------------------------------- */

  let notification: SesNotification;
  try {
    notification = JSON.parse(envelope.Message ?? '{}') as SesNotification;
  } catch {
    // Verified but unreadable: genuinely from AWS, genuinely not something this
    // understands. Retrying will produce the same bytes.
    console.error('[ses-events] verified notification could not be parsed');
    return NextResponse.json({ ok: true, outcome: 'unparsed' });
  }

  const result = await record(notification);

  if (!result.ok) {
    console.error('[ses-events] failed to record a', result.kind);
    return NextResponse.json({ error: 'not recorded' }, { status: 500 });
  }

  return NextResponse.json({ ok: true, outcome: result.kind });
}
