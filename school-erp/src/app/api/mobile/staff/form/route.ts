import { NextResponse } from 'next/server';

import { staffFormForPhone } from '@/features/staff/mobile-form';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/** The staff form as this school has arranged it — `{ staffId? }`, blank to add. */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  const staffId = uuidOf(body, 'staffId');
  if (body.staffId !== undefined && body.staffId !== null && !staffId) {
    return NextResponse.json({ ok: false, message: 'That is not a staff id.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to open staff records.', async () => {
    const form = await staffFormForPhone(staffId);
    if (!form) return { ok: false, message: 'That person could not be found.' };
    return { ok: true, form };
  });
}
