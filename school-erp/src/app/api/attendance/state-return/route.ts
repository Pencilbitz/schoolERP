import { NextResponse } from 'next/server';

import { buildAttendanceSummaryWorkbook } from '@/features/attendance/attendance-summary-workbook';
import { loadAttendanceReport } from '@/features/attendance/reports';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * The generic state-return export — every child on the roll, admission
 * number, class, section, and the month's tallies.
 *
 * A route handler rather than a server action for the same reason
 * `/api/exams/marks/[action]` is one: the response is a file with a
 * `Content-Disposition` header, which a server action cannot usefully return.
 * Auth is checked by hand (`getSession` + `can`) rather than `requirePage`,
 * which redirects on denial — the wrong response to a `fetch`/download.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  if (!can({ role: session.role, permissions: session.permissions }, 'attendance', 'export')) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  const url = new URL(request.url);
  const month = url.searchParams.get('month');

  const report = await loadAttendanceReport(month);
  const buffer = await buildAttendanceSummaryWorkbook({
    schoolName: session.school?.name ?? 'School',
    monthLabel: report.monthLabel,
    students: report.allStudents,
  });

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'content-type': XLSX,
      'content-disposition': `attachment; filename="attendance-${report.month}.xlsx"`,
    },
  });
}
