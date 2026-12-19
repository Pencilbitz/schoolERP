import { NextResponse } from 'next/server';

/**
 * Where Spring Edge posts WhatsApp events: delivery reports and parents'
 * replies.
 *
 * WhatsApp was withdrawn on 2026-12-18, so nothing is recorded any more. The
 * route stays and answers 200 because the Spring Edge account may still point
 * here: a 404 or a 5xx would only make it retry the same event (after 1, 5 and
 * 15 minutes) for nothing.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(): Promise<NextResponse> {
  return NextResponse.json({ ok: true, ignored: 'WhatsApp is no longer offered' });
}
