import { NextResponse } from 'next/server';

/**
 * Where Spring Edge reports what happened to an SMS.
 *
 * SMS was withdrawn on 2026-12-18, so nothing is recorded any more. The route
 * stays and answers 200 because a report for a message sent before then may
 * still arrive, and a 404 would only make Spring Edge send it again.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function ignored(): NextResponse {
  return NextResponse.json({ ok: true, ignored: 'SMS is no longer offered' });
}

export async function GET(): Promise<NextResponse> {
  return ignored();
}

export async function POST(): Promise<NextResponse> {
  return ignored();
}
