import { NextResponse } from 'next/server';

import { mobileEnterDoor } from '@/lib/auth/mobile-auth';

import { bearerToken } from '../bearer';

/**
 * Walking through one of the doors the signed-in person holds.
 *
 * Reached twice: once from the chooser, when a sign-in found more than one way
 * in, and again whenever somebody switches school from inside the app. Both are
 * the same operation — the session is already real, and what changes is which
 * tenant it stands in.
 *
 * The body names a school id and a kind and nothing else. The door itself is
 * rebuilt server-side from this person's own memberships, so the worst a
 * crafted request can do is name a door they already had.
 */
export async function POST(request: Request) {
  const token = bearerToken(request);
  if (!token) {
    return NextResponse.json(
      { ok: false, reason: 'expired', message: 'Sign in again.' },
      { status: 401 },
    );
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  }

  const input = body as { schoolId?: unknown; kind?: unknown };

  /*
    The three kinds `listDoors` can produce. `student` is the one the activation
    desk mints (see `@/lib/auth/doors`): leaving it out here would have refused
    a student login's only door as a malformed REQUEST, which is both the wrong
    answer and the wrong status code.
  */
  if (
    typeof input.schoolId !== 'string' ||
    (input.kind !== 'staff' && input.kind !== 'parent' && input.kind !== 'student')
  ) {
    return NextResponse.json({ ok: false, message: 'Choose a school.' }, { status: 400 });
  }

  return NextResponse.json(await mobileEnterDoor(token, input.schoolId, input.kind));
}
