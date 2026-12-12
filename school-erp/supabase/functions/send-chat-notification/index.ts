// supabase/functions/send-chat-notification/index.ts
//
// Fans a chat message out to every OTHER participant's FCM device tokens.
//
// Sibling to send-notification, not a generalisation of it: that function
// targets an audience (class/section/staff) resolved from a `communications`
// row; this one's audience is exactly a conversation's participant list minus
// the sender — a 1:1 conversation has one recipient, a class/department group
// (0121) can have many — resolved from `conversation_participants`, and is
// invoked once per message rather than once per campaign.
//
// `conversations.participant_a/participant_b` (the 0111 shape this function
// originally read) were dropped in 0116 when groups replaced the fixed pair
// with `conversation_participants` — this function was not updated at the
// time, which meant every chat push, DM or group, silently failed. This
// rewrite is that fix, not just the group-support addition.
//
// Runs with the service-role key so it can read device tokens and holds the
// Firebase service-account credential — neither may ever reach the browser.
// The caller is verified as a participant of the conversation before anything
// is sent, and every OTHER participant (not the sender) receives the push.
//
// Deploy:
//   supabase functions deploy send-chat-notification --use-api

import { createClient } from 'jsr:@supabase/supabase-js@2';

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

  const encodedSignature = btoa(String.fromCharCode(...new Uint8Array(signature)))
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const { conversationId, messageId } = await req.json();
    if (!conversationId || !messageId) {
      return json({ error: 'conversationId and messageId are required' }, 400);
    }

    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    // 1. Authenticate the caller and confirm they are a participant.
    const jwt = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
    const { data: userData, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !userData.user) return json({ error: 'Not authenticated' }, 401);

    const { data: conversation } = await admin
      .from('conversations')
      .select('id, school_id')
      .eq('id', conversationId)
      .single();

    if (!conversation) return json({ error: 'Conversation not found' }, 404);
    const callerId = userData.user.id;

    const { data: participants } = await admin
      .from('conversation_participants')
      .select('profile_id')
      .eq('conversation_id', conversationId);
    const participantIds = (participants ?? []).map((row: { profile_id: string }) => row.profile_id);

    if (!participantIds.includes(callerId)) {
      return json({ error: 'Not a participant of this conversation' }, 403);
    }
    const recipientIds = participantIds.filter((id) => id !== callerId);
    if (recipientIds.length === 0) return json({ ok: true, delivered: 0, note: 'No other participants' });

    // 2. Load the message and the sender's display name.
    const [{ data: message }, { data: sender }] = await Promise.all([
      admin.from('messages').select('id, body, sender_id').eq('id', messageId).single(),
      admin.from('profiles').select('full_name').eq('id', callerId).maybeSingle(),
    ]);
    if (!message) return json({ error: 'Message not found' }, 404);

    // 3. Resolve every recipient's device tokens.
    const { data: devices } = await admin
      .from('device_tokens')
      .select('token')
      .eq('school_id', conversation.school_id)
      .in('profile_id', recipientIds);
    const tokens = (devices ?? []).map((row: { token: string }) => row.token);

    if (tokens.length === 0) return json({ ok: true, delivered: 0, note: 'No registered devices' });

    // 4. Deliver through FCM.
    const rawAccount = Deno.env.get('FIREBASE_SERVICE_ACCOUNT');
    if (!rawAccount) return json({ error: 'Push is not configured on this deployment' }, 500);

    const account: ServiceAccount = JSON.parse(rawAccount);
    const accessToken = await getAccessToken(account);
    const endpoint = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;

    const senderName = sender?.full_name ?? 'New message';
    // `@[Name](id)` mention tokens (see src/features/chat/mentions.ts) must
    // never reach a push notification as literal markup.
    const plainBody = message.body ? String(message.body).replace(/@\[([^\]]+)\]\([0-9a-f-]{36}\)/gi, '@$1') : null;
    const body = plainBody ? plainBody.slice(0, 120) : '📎 Sent an attachment';

    let delivered = 0;
    let failed = 0;
    const stale: string[] = [];

    const outcomes = await Promise.all(
      tokens.map(async (token) => {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: {
              token,
              notification: { title: senderName, body },
              data: { conversationId: String(conversationId), messageId: String(messageId) },
              webpush: { fcmOptions: { link: '/chat' } },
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

    if (stale.length > 0) await admin.from('device_tokens').delete().in('token', stale);

    return json({ ok: true, delivered, failed, pruned: stale.length });
  } catch (error) {
    return json({ error: String(error) }, 500);
  }
});
