import { NextResponse } from 'next/server';
import { z } from 'zod';

import { notifyTaskUpdate } from '@/features/tasks/notify';
import { createAdminClient } from '@/lib/supabase/server';

import { bearerToken } from '../../auth/bearer';

/**
 * The app's way to tell the other person about a task it just created, moved,
 * reassigned or commented on.
 *
 * ── Why the phone needs a door ─────────────────────────────────────────────
 * The app calls the 0644 `task_*` functions straight through Supabase, so no
 * server action runs and nothing on the server knows a task moved. The web's
 * actions hand the trail row to `notifyTaskUpdate`, which rings the bell AND
 * pushes; a bell written from SQL would never reach a phone (see 0616). This
 * route hands the same row to the same function.
 *
 * ── What it trusts ─────────────────────────────────────────────────────────
 * Only the update's id comes from the body. The row is read back with the
 * service role and must have been written BY the caller (proved by
 * `auth.getUser`) within the last few minutes. Who is told and in what words
 * are decided from the rows, and `notifyTaskUpdate` announces each update at
 * most once — so a retried call, or a client sending twice, rings nothing new.
 * The same shape as `/api/mobile/chat/notify`.
 *
 * Every refusal about the request comes back 200 with `ok: false`, the
 * convention every route under `/api/mobile` follows (captive portals rewrite
 * non-2xx bodies). 4xx is only for a request this app should never make.
 */

const FRESH_MS = 10 * 60 * 1000;

const bodySchema = z.object({ updateId: z.string().uuid() });

export async function POST(request: Request) {
  const token = bearerToken(request);
  if (!token) {
    return NextResponse.json({ ok: false, reason: 'expired', message: 'Sign in again.' }, { status: 401 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: 'Name the update.' }, { status: 400 });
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

    const { data: update } = await admin
      .from('staff_task_updates')
      .select('author, created_at')
      .eq('id', parsed.data.updateId)
      .maybeSingle();

    if (!update || update.author !== claimed.user.id) {
      return NextResponse.json({ ok: false, message: 'That is not an update you made.' });
    }
    if (Date.now() - new Date(update.created_at).getTime() > FRESH_MS) {
      return NextResponse.json({ ok: false, message: 'That update is too old to announce.' });
    }

    const reached = await notifyTaskUpdate(parsed.data.updateId);
    return NextResponse.json({ ok: true, reached });
  } catch (error) {
    console.error('[mobile-tasks-notify] threw:', error);
    return NextResponse.json({ ok: false, message: 'The notification could not be sent.' });
  }
}
