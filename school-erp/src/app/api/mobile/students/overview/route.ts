import { NextResponse } from 'next/server';

import { loadStudentOverview } from '@/features/students/mobile-overview';
import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/**
 * One student's 360 for the phone: the web dashboard's figures, the record in
 * the school's own arrangement, and the file's tabs, in one answer.
 *
 * The page's own gates, applied the page's own way: `requirePage('students')`
 * to open it at all, `canView(…, 'fees')` for the money and `'health'` for the
 * sick-room log. Everything is read as the phone's user. See
 * `features/students/mobile-overview.ts`.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  const studentId = body ? uuidOf(body, 'studentId') : null;
  if (!studentId) {
    return NextResponse.json({ ok: false, message: 'Name the student.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to open student records.', async () => {
    const session = await requirePage('students');
    const ctx = { role: session.role, permissions: session.permissions };
    const overview = await loadStudentOverview(await createClient(), studentId, {
      fees: canView(ctx, 'fees'),
      health: canView(ctx, 'health'),
    });
    if (!overview) return { ok: false, message: 'That student could not be found.' };
    return { ok: true, overview };
  });
}
