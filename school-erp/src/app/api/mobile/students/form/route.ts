import { NextResponse } from 'next/server';

import { getDirectEnrolNotice } from '@/features/students/direct-enrol';
import { studentFormForPhone } from '@/features/students/mobile-form';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/**
 * The student form as this school has arranged it, with the record's current
 * values — or a blank one, to add a child. `{ studentId? }`.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  const studentId = uuidOf(body, 'studentId');
  if (body.studentId !== undefined && body.studentId !== null && !studentId) {
    return NextResponse.json({ ok: false, message: 'That is not a student id.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to open student records.', async () => {
    const form = await studentFormForPhone(studentId);
    if (!form) return { ok: false, message: 'That student could not be found.' };
    // A school that admits through the Admission Desk is asked which door it
    // meant before a blank form opens, as the web's "Add student" asks
    // (`AddStudentButton`). Read only for a new record somebody may save.
    const notice = !studentId && form.canEdit ? await getDirectEnrolNotice() : null;
    return {
      ok: true,
      form,
      enrolNotice: notice?.ask ? { openRecords: notice.openRecords } : null,
    };
  });
}
