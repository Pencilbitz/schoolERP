import { NextResponse } from 'next/server';

import { enquiryFormForPhone } from '@/features/admission/mobile-form';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/** The admission record form for the phone. See `features/admission/mobile-form.ts`. */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  const enquiryId = uuidOf(body, 'enquiryId');
  if (body.enquiryId !== undefined && body.enquiryId !== null && !enquiryId) {
    return NextResponse.json({ ok: false, message: 'That is not a record id.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to open admission records.', async () => {
    const form = await enquiryFormForPhone(enquiryId, body.stage, body.quick === true);
    if (!form) return { ok: false, message: 'That record could not be found.' };
    return { ok: true, form };
  });
}
