import { NextResponse } from 'next/server';
import { z } from 'zod';

import { pushChatMessage } from '@/features/chat/push';
import { createAdminClient } from '@/lib/supabase/server';

import { bearerToken } from '../../auth/bearer';

/**
 * The app's way to ring the other participants of a chat message it just sent.
 *
 * ── Why the phone needs a door at all ──────────────────────────────────────
 * The app writes chat messages straight into `messages` through Supabase, so
 * no server action runs and nothing on the server knows a message was sent. It
 * used to invoke the `send-chat-notification` edge function for that, which
 * was never deployed (404), so a message sent from a phone reached the other
 * side's open thread and never their notification shade. This route hands the
 * message to `pushChatMessage`, the same sender the web's own chat uses.
 *
 * ── What it trusts ─────────────────────────────────────────────────────────
 * Only the message id comes from the body, and nothing about the message: the
 * row is read back with the service role, and it must have been written by
 * the caller (proved by `auth.getUser`) within the last few minutes. So a
 * client can only ring for its own fresh message, once per message it really
 * sent, which is no more than sending another message would do. Who is told
 * and in what words are decided server-side from the conversation itself.
 *
 * Every refusal about the request comes back 200 with `ok: false`, the
 * convention every route under `/api/mobile` follows (captive portals rewrite
 * non-2xx bodies). 4xx is only for a request this app should never make.
 */

/** How old a message may be and still be announced. */
const FRESH_MS = 10 * 60 * 1000;

const bodySchema = z.object({ messageId: z.string().uuid() });

export async function POST(request: Request) {
  const token = bearerToken(request);
  if (!token) {
    return NextResponse.json(
      { ok: false, reason: 'expired', message: 'Sign in again.' },
      { status: 401 },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: 'Name the message.' }, { status: 400 });
  }

  try {
    const admin = createAdminClient();

    const { data: claimed, error: claimError } = await admin.auth.getUser(token);
    if (claimError || !claimed.user) {
      return NextResponse.json(
        { ok: false, reason: 'expired', message: 'Your session has expired.' },
        { status: 401 },
      );
    }

    const { data: message } = await admin
      .from('messages')
      .select('sender_id, created_at')
      .eq('id', parsed.data.messageId)
      .maybeSingle();

    if (!message || message.sender_id !== claimed.user.id) {
      return NextResponse.json({ ok: false, message: 'That is not a message you sent.' });
    }
    if (Date.now() - new Date(message.created_at).getTime() > FRESH_MS) {
      return NextResponse.json({ ok: false, message: 'That message is too old to announce.' });
    }

    const outcome = await pushChatMessage(parsed.data.messageId);
    return NextResponse.json({
      ok: outcome.skipped !== 'error',
      reached: outcome.reached,
      status: outcome.skipped ?? 'sent',
    });
  } catch (error) {
    console.error('[mobile-chat-notify] threw:', error);
    return NextResponse.json({ ok: false, message: 'The notification could not be sent.' });
  }
}
