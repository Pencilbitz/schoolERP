import { NextResponse } from 'next/server';

import { myReportCard } from '@/features/exams/my-report-card';
import { requireParentPage } from '@/lib/auth/parent-session';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/**
 * One released report card for the parent app — the web's `/parent/results`
 * "View" dialog.
 *
 *   { studentId, examId } → { html, title }
 *
 * The HTML is `myReportCard`'s, laid out on the design the school stamped on
 * the publication, so the card the app previews is the card the web shows and
 * the office prints. The app turns it into a PDF on the phone and previews it
 * in-app (with Share/Save), instead of handing the family to a browser that
 * then asks them to sign in a second time.
 *
 * `requireParentPage('parent_results')` is the page's own gate; the definer
 * reads inside `myReportCard` check the child and the release themselves.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });

  return asMobileCaller(request, 'You are not allowed to open report cards.', async () => {
    const studentId = uuidOf(body, 'studentId');
    const examId = uuidOf(body, 'examId');
    if (!studentId || !examId) return { ok: false, message: 'Name the child and the exam.' };
    await requireParentPage('parent_results');
    const result = await myReportCard({ studentId, examId });
    if (!result.ok) return { ok: false, message: result.error };
    return { ok: true, html: result.data.html, title: result.data.title };
  });
}
