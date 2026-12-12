// supabase/functions/send-notification/index.ts
//
// Fans a communication out to Firebase Cloud Messaging.
//
// Runs with the service-role key so it can read device tokens across the
// tenant, and holds the Firebase service-account credential — neither may ever
// reach the browser. The caller is verified as an authenticated member of the
// school that owns the message before anything is sent.
//
// Deploy:
//   supabase functions deploy send-notification
//   supabase secrets set FIREBASE_SERVICE_ACCOUNT='<service-account-json>'

// @ts-expect-error
import { createClient } from 'jsr:@supabase/supabase-js@2';

// @ts-expect-error
declare const Deno: any;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}


interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id: string;
}


/** Mint a short-lived OAuth access token for the FCM v1 API. */
async function getAccessToken(account: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  };

  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  const unsigned = `${encode(header)}.${encode(claims)}`;

  const pem = account.private_key
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s/g, '');
  const der = Uint8Array.from(atob(pem), (char) => char.charCodeAt(0));

  const key = await crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(unsigned),
  );

  const encodedSignature = btoa(
    Array.from(new Uint8Array(signature))
      .map((byte) => String.fromCharCode(byte))
      .join('')
  )
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${encodedSignature}`,
    }),
  });

  const token = await response.json();
  if (!token.access_token) throw new Error(`Token exchange failed: ${JSON.stringify(token)}`);
  return token.access_token as string;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const { communicationId, profileIds } = await req.json();
    if (!communicationId) return json({ error: 'communicationId is required' }, 400);

    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    // 1. Authenticate the caller.
    const jwt = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
    const { data: userData, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !userData.user) return json({ error: 'Not authenticated' }, 401);

    const { data: caller } = await admin
      .from('profiles')
      .select('school_id, role')
      .eq('id', userData.user.id)
      .single();

    if (!caller?.school_id) return json({ error: 'No tenant context' }, 403);

    // 2. Load the message and confirm it belongs to the caller's school.
    const { data: message } = await admin
      .from('communications')
      .select('*')
      .eq('id', communicationId)
      .eq('school_id', caller.school_id)
      .single();

    if (!message) return json({ error: 'Message not found' }, 404);
    if (message.status === 'sent') return json({ error: 'Already sent' }, 400);

    // 3. Resolve the target device tokens for this audience.
    let tokenQuery = admin
      .from('device_tokens')
      .select('token')
      .eq('school_id', caller.school_id);

    // A campaign composed under the segment model (0143) names the people it
    // reached by profile, because "staff" and "parents" cannot express "these
    // five departments and every father". When that list is supplied it is
    // authoritative; the audience words remain for campaigns composed before
    // it, so nothing that worked yesterday changes.
    //
    // An EMPTY array is not the same as an absent one: it means the cascade
    // routed nobody to push, and must send to nobody rather than to everybody.
    if (Array.isArray(profileIds)) {
      if (profileIds.length === 0) {
        await admin
          .from('communications')
          .update({ status: 'sent', sent_at: new Date().toISOString(), delivered_count: 0 })
          .eq('id', communicationId);
        return json({ delivered: 0, failed: 0 });
      }
      tokenQuery = tokenQuery.in('profile_id', profileIds);
    } else {
      if (message.audience === 'staff') tokenQuery = tokenQuery.eq('audience', 'staff');
      if (message.audience === 'parents') tokenQuery = tokenQuery.eq('audience', 'parents');
    }

    const { data: devices } = await tokenQuery;
    const tokens = (devices ?? []).map((row: { token: string }) => row.token);

    if (tokens.length === 0) {
      await admin
        .from('communications')
        .update({ status: 'sent', sent_at: new Date().toISOString(), delivered_count: 0 })
        .eq('id', communicationId);
      return json({ ok: true, delivered: 0, failed: 0, note: 'No registered devices' });
    }

    // 4. Deliver through FCM.
    const rawAccount = Deno.env.get('FIREBASE_SERVICE_ACCOUNT');
    if (!rawAccount) {
      await admin
        .from('communications')
        .update({ status: 'failed', error: 'FIREBASE_SERVICE_ACCOUNT is not set' })
        .eq('id', communicationId);
      return json({ error: 'Push is not configured on this deployment' }, 500);
    }

    const account: ServiceAccount = JSON.parse(rawAccount);
    const accessToken = await getAccessToken(account);
    const endpoint = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;

    let delivered = 0;
    let failed = 0;
    const stale: string[] = [];

    // FCM v1 sends one message per token; batch the requests to stay responsive.
    const BATCH = 20;
    for (let index = 0; index < tokens.length; index += BATCH) {
      const batch = tokens.slice(index, index + BATCH);

      const outcomes = await Promise.all(
        batch.map(async (token: string): Promise<{ ok: boolean; token: string; stale?: boolean }> => {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token,
                notification: { title: message.title, body: message.body },
                data: { communicationId: String(message.id), channel: String(message.channel) },
                webpush: { fcmOptions: { link: '/communication' } },
              },
            }),
          });

          if (response.ok) return { ok: true, token };

          const error = await response.json().catch(() => ({}));
          const code = error?.error?.details?.[0]?.errorCode;
          return { ok: false, token, stale: code === 'UNREGISTERED' };
        }),
      );

      for (const outcome of outcomes) {
        if (outcome.ok) delivered += 1;
        else {
          failed += 1;
          if (outcome.stale) stale.push(outcome.token);
        }
      }

      /**
       * ── Why a push writes to `message_log` ────────────────────────────────
       * SMS and email have recorded who they reached since 0051. Push did not,
       * so `vw_communication_reach` reported a push campaign as `0 messages`
       * however many phones it actually lit up — and when a parent said they
       * were never told, the school had a counter and no names.
       *
       * `message_log.channel` admits `push` since 0115. The device token is
       * recorded rather than the person: FCM addresses a DEVICE, one person may
       * have three, and pretending otherwise would make the count disagree with
       * `delivered`. Truncated because a token is 150+ characters and the
       * column is for recognising a row, not for re-sending to it.
       */
      const logRows = outcomes.map((outcome: { ok: boolean; token: string; stale?: boolean }) => ({
        school_id: caller.school_id,
        channel: 'push',
        purpose: 'communication.send',
        recipient: `device:${outcome.token.slice(0, 12)}…`,
        status: outcome.ok ? 'sent' : 'failed',
        provider: 'fcm',
        error: outcome.ok ? null : outcome.stale ? 'Token no longer registered' : 'Rejected by FCM',
        entity_type: 'communications',
        entity_id: communicationId,
      }));

      // Never let the bookkeeping fail the send: the phones have already been
      // lit up, and a lost log row is a gap in the record, not a failed
      // campaign. Same rule `lib/messaging` follows on the app side.
      const { error: logError } = await admin.from('message_log').insert(logRows);
      if (logError) console.error('[send-notification] message_log:', logError.message);
    }

    // 5. Drop tokens Firebase reported as no longer valid.
    if (stale.length > 0) {
      await admin.from('device_tokens').delete().in('token', stale);
    }

    await admin
      .from('communications')
      .update({
        status: 'sent',
        sent_at: new Date().toISOString(),
        delivered_count: delivered,
        failed_count: failed,
        error: null,
      })
      .eq('id', communicationId);

    return json({ ok: true, delivered, failed, pruned: stale.length });
  } catch (error) {
    return json({ error: String(error) }, 500);
  }
});
