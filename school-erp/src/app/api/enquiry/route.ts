import { NextResponse } from 'next/server';

import { enquirySchema, saveEnquiry } from '@/features/marketing/enquiries';

/**
 * Where the landing page's demo form posts.
 *
 * ── Why this is public, and what that forces ──────────────────────────────
 * The whole point is that a stranger with no account can reach it, so there is
 * no session to check and no tenant to scope to. Everything that would normally
 * be done by the auth layer has to be done by the schema instead: every field
 * is length-capped in `enquirySchema` before a byte reaches storage.
 *
 * ── The status is the answer now ──────────────────────────────────────────
 * The form used to ignore it: saving was best-effort because WhatsApp opened
 * either way, so a 500 cost nothing. That hand-off is gone — this write IS the
 * enquiry — and the dialog reads `response.ok` to decide between a tick and an
 * apology. So the codes here are load-bearing, not decoration: 422 for a body
 * the schema refused, 500 for a save that did not happen, and 200 ONLY once the
 * object is in the bucket.
 */
export async function POST(request: Request) {
  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: 'Expected JSON' }, { status: 400 });
  }

  const parsed = enquirySchema.safeParse(payload);

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'That did not look right' },
      { status: 422 },
    );
  }

  try {
    const key = await saveEnquiry(parsed.data);
    return NextResponse.json({ ok: true, key });
  } catch (error) {
    console.error('[enquiry] could not save', error);
    return NextResponse.json({ error: 'Could not save that' }, { status: 500 });
  }
}
