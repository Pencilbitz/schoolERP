import { NextResponse } from 'next/server';

import { saveStaffFromPhone } from '@/features/staff/mobile-form';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/**
 * Adds a member of staff, or saves changes to one, through the web's own
 * `createStaff` / `updateStaff`. `{ staffId?, values: { "<source>:<key>": value } }`.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  const staffId = uuidOf(body, 'staffId');
  if (body.staffId !== undefined && body.staffId !== null && !staffId) {
    return NextResponse.json({ ok: false, message: 'That is not a staff id.' }, { status: 400 });
  }
  const values = body.values;
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    return NextResponse.json({ ok: false, message: 'Send the values to save.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to change staff records.', async () => {
    const result = await saveStaffFromPhone(staffId, values as Record<string, unknown>);
    return { ...result };
  });
}
