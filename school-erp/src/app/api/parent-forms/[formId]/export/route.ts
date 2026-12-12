import { NextResponse } from 'next/server';

import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import { loadFormResponses } from '@/features/parent-forms/responses';
import { buildParentFormWorkbook } from '@/features/parent-forms/workbook';
import { safeSegment } from '@/features/parent-forms/files';

/**
 * The responses, as a spreadsheet.
 *
 * A route handler rather than a server action, for the reason
 * `/api/attendance/state-return` is one: the response is a file with a
 * `Content-Disposition` header, which an action cannot usefully return. Auth is
 * checked by hand because `requirePage` REDIRECTS on denial, and a redirect is
 * the wrong answer to a download — the browser follows it and saves the login
 * page as `responses.xlsx`.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ formId: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  if (!can({ role: session.role, permissions: session.permissions }, 'communication', 'export')) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  const { formId } = await params;
  const bundle = await loadFormResponses(formId);
  if (!bundle) return NextResponse.json({ error: 'That form no longer exists.' }, { status: 404 });

  const buffer = await buildParentFormWorkbook({
    schoolName: session.school?.name ?? 'School',
    form: bundle.form,
    questions: bundle.questions,
    rows: bundle.rows,
  });

  const name = safeSegment(bundle.form.title).slice(0, 60) || 'form';

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'content-type': XLSX,
      'content-disposition': `attachment; filename="${name}-responses.xlsx"`,
    },
  });
}
