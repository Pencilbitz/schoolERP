import { NextResponse } from 'next/server';

import { saveEnquiryFromPhone } from '@/features/admission/mobile-form';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/** Saves the phone's admission form through `createEnquiry` / `updateEnquiry`. */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  const enquiryId = uuidOf(body, 'enquiryId');
  if (body.enquiryId !== undefined && body.enquiryId !== null && !enquiryId) {
    return NextResponse.json({ ok: false, message: 'That is not a record id.' }, { status: 400 });
  }
  const values = body.values;
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    return NextResponse.json({ ok: false, message: 'Send the values to save.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to change admission records.', async () => {
    const result = await saveEnquiryFromPhone(enquiryId, values as Record<string, unknown>, body.stage);
    return { ...result };
  });
}
