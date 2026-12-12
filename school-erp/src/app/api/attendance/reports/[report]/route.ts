import { NextResponse, type NextRequest } from 'next/server';

import { findAttendanceReport } from '@/features/attendance/reporting/definitions';
import {
  AttendanceReportInputError,
  isTableReport,
  runAttendanceReport,
  type AttendanceFilters,
} from '@/features/attendance/reporting/queries';
import { buildSimpleReportWorkbook } from '@/features/attendance/simple-report-workbook';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * One route for every attendance report, in both shapes it is asked for.
 *
 * `?format=xlsx` returns a workbook; anything else returns the JSON the shared
 * screen renders. Two formats on one route rather than two routes on purpose:
 * the filters are identical, and a separate export endpoint is exactly how a
 * spreadsheet ends up disagreeing with the table it was downloaded from.
 *
 * Auth is checked by hand rather than through `requirePage`, for the same
 * reason `/api/attendance/state-return` does: `requirePage` redirects on
 * denial, and a redirect is the wrong answer to a `fetch` or a download.
 *
 * The report key resolves through the catalogue, so a link carrying the
 * numbered code ('2.1') lands on the same report as the slug.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ report: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });

  const { report: requested } = await params;
  const known = findAttendanceReport(requested);

  if (!known || known.external || !isTableReport(known.id)) {
    return NextResponse.json({ error: `Unknown attendance report: ${requested}` }, { status: 404 });
  }

  const access = { role: session.role, permissions: session.permissions };
  const page = known.staffScoped ? 'staff' : 'attendance';

  if (!can(access, page)) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const read = (name: string) => searchParams.get(name) || undefined;
  const wantsWorkbook = read('format') === 'xlsx';

  if (wantsWorkbook && !can(access, page, 'export')) {
    return NextResponse.json({ error: 'You may not export this report.' }, { status: 403 });
  }

  /*
   * Every filter any attendance report understands, read once. A key a report
   * does not offer is simply never sent; a key sent to a report that ignores
   * it changes nothing rather than erroring, so a URL pasted from one report
   * into another degrades to that report's defaults.
   */
  const filters: AttendanceFilters = {
    from: read('from'),
    to: read('to'),
    date: read('date'),
    className: read('className'),
    section: read('section'),
    gender: read('gender'),
    studentStatus: read('studentStatus'),
    threshold: read('threshold'),
    minDays: read('minDays'),
    minMarked: read('minMarked'),
    source: read('source'),
    status: read('status'),
    monthsBack: read('monthsBack'),
    enrolled: read('enrolled'),
    who: read('who'),
    deviceStatus: read('deviceStatus'),
    departmentId: read('departmentId'),
    staffId: read('staffId'),
    lateAfter: read('lateAfter'),
  };

  try {
    /*
     * What the caller may see, resolved here rather than inside the query:
     * the Biometric Enrolment Gap report covers both registers, and its staff
     * half is a staff record even though the report itself is not.
     */
    const data = await runAttendanceReport(known.id, filters, { staff: can(access, 'staff') });

    if (!wantsWorkbook) return NextResponse.json({ data });

    const buffer = await buildSimpleReportWorkbook({
      schoolName: session.school?.name ?? 'School',
      title: data.period ? `${known.title} — ${data.period.label}` : known.title,
      headers: data.columns.map((column) => column.label),
      rows: data.rows.map((row) =>
        data.columns.map((column) => {
          const value = row[column.key];
          return value === null || value === undefined ? '' : value;
        }),
      ),
    });

    const stamp = data.period ? `-${data.period.from}` : '';
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'content-type': XLSX,
        'content-disposition': `attachment; filename="attendance-${known.id}${stamp}.xlsx"`,
      },
    });
  } catch (cause) {
    /* A window the reader chose that this report cannot answer is their
       input, not a fault — 400, and no log line, because a stack trace per
       over-wide date range is noise in the server log rather than a signal. */
    if (cause instanceof AttendanceReportInputError) {
      return NextResponse.json({ error: cause.message }, { status: 400 });
    }

    console.error(`Attendance report ${known.id} failed:`, cause);
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : 'Failed to load report data' },
      { status: 500 },
    );
  }
}
