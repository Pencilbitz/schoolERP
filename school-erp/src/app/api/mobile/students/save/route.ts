import { NextResponse } from 'next/server';

import { saveStudentFromPhone } from '@/features/students/mobile-form';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/**
 * Adds a student, or saves changes to one, through the web's own
 * `createStudent` / `updateStudent` — so the school's required fields, its
 * custom fields, the section's seats and the fee-category lock all apply
 * exactly as they do in the browser. `{ studentId?, values: { "<source>:<key>": value } }`.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  const studentId = uuidOf(body, 'studentId');
  if (body.studentId !== undefined && body.studentId !== null && !studentId) {
    return NextResponse.json({ ok: false, message: 'That is not a student id.' }, { status: 400 });
  }
  const values = body.values;
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    return NextResponse.json({ ok: false, message: 'Send the values to save.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to change student records.', async () => {
    const result = await saveStudentFromPhone(studentId, values as Record<string, unknown>);
    return { ...result };
  });
}
