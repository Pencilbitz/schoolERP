import { NextResponse } from 'next/server';

import { buildSimpleReportWorkbook } from '@/features/attendance/simple-report-workbook';
import { loadAttendanceReport } from '@/features/attendance/reports';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * The monthly dashboard's "by class" table, as a workbook.
 *
 * This used to serve three reports — Shortage, Irregular and Summary — each
 * picking its own headers and rows out of the same `loadAttendanceReport`
 * result. Shortage and Irregular are now catalogue reports rendered by the
 * shared shell, and they export through `../route.ts` with `?format=xlsx`,
 * which builds the workbook from the very columns the screen is showing.
 * Keeping a second, hand-written column list for them here is exactly how a
 * spreadsheet comes to disagree with the table it was downloaded from.
 *
 * What is left is the one caller that is not a catalogue report: the monthly
 * dashboard at `/attendance/reports/summary`, which is a page of stat cards, a
 * trend chart and an email schedule rather than a table, and so has no shared
 * shell to export through.
 *
 * Auth is checked by hand, same reasoning as `/api/attendance/state-return`:
 * this is a file download, and `requirePage`'s redirect-on-denial is the wrong
 * response to a `fetch`.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function GET(request: Request, context: { params: Promise<{ report: string }> }) {
  const { report } = await context.params;
  if (report !== 'summary') {
    return NextResponse.json(
      { error: 'Unknown report. Catalogue reports export through /api/attendance/reports/<id>?format=xlsx.' },
      { status: 404 },
    );
  }

  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  if (!can({ role: session.role, permissions: session.permissions }, 'attendance', 'export')) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  const url = new URL(request.url);
  const month = url.searchParams.get('month');
  const className = url.searchParams.get('class') || null;
  const section = url.searchParams.get('section') || null;

  const dbReport = await loadAttendanceReport(month);

  /**
   * Class and section narrow the table here rather than in the query.
   * `classes` comes from the whole-school `attendance_month_facts` RPC, which
   * takes no class argument — passing one through would leave every class in
   * the table and merely zero out the strength of the ones outside the filter.
   * The dashboard filters its own copy the same way, for the same reason.
   */
  const classes = dbReport.classes.filter(
    (row) => (!className || row.className === className) && (!section || row.section === section),
  );

  const buffer = await buildSimpleReportWorkbook({
    schoolName: session.school?.name ?? 'School',
    title: `Attendance summary — ${dbReport.monthLabel}`,
    headers: [
      'Class',
      'Section',
      'Strength',
      'Working days',
      'Present',
      'Late',
      'Absent',
      'Leave',
      'Percent',
    ],
    rows: classes.map((row) => [
      row.className,
      row.section ?? '',
      row.strength,
      row.workingDays,
      row.present,
      row.late,
      row.absent,
      row.leave,
      row.percent ?? '',
    ]),
  });

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'content-type': XLSX,
      'content-disposition': `attachment; filename="attendance-summary-${dbReport.month}.xlsx"`,
    },
  });
}
