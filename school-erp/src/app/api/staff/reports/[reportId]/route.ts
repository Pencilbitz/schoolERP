import { NextResponse, type NextRequest } from 'next/server';

import {
  getClassroomResourceReport,
  getStaffBirthdayReport,
  getStaffCustomCountReport,
  getStaffCustomListReport,
  getStaffCustomReport,
  getStaffJoineesReport,
  type StaffFilters,
  type StaffReportResult,
} from '@/features/staff/reports/queries';
import { findStaffReport } from '@/features/staff/reports/definitions';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * One route for every staff report.
 *
 * The reports used to read the database straight from the browser with the
 * anon client — which worked only because RLS held, meant the whole staffroom
 * was downloaded to filter five rows out of it, and left the module with no
 * single place where a report's inputs are validated. This is that place.
 *
 * The report key is resolved through the catalogue, so a link carrying the old
 * numbered code ('2.1') lands on the same report as the slug.
 */

type Handler = (schoolId: string, filters: StaffFilters) => Promise<StaffReportResult>;

const HANDLERS: Record<string, Handler> = {
  'custom-list': getStaffCustomListReport,
  'custom-report': getStaffCustomReport,
  'custom-count': getStaffCustomCountReport,
  birthday: getStaffBirthdayReport,
  joinees: getStaffJoineesReport,
  'classroom-resource-consumption': getClassroomResourceReport,
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ reportId: string }> },
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  /*
   * Authorisation, not just authentication. Checked by hand rather than through
   * `requirePage` for the same reason `/api/attendance/reports/[report]` does:
   * `requirePage` redirects on denial, and a redirect is the wrong answer to a
   * `fetch`. The page key is the one the screen that renders this report opens
   * under, so a role that cannot open the report cannot pull it as JSON either.
   */
  if (!can({ role: session.role, permissions: session.permissions }, 'staff')) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  const { reportId } = await params;

  // Both the slug and the numbered code resolve here, so `/2.1` and
  // `/birthday` are the same report rather than one of them being a 404.
  const known = findStaffReport(reportId);
  const handler = HANDLERS[known?.id ?? reportId];

  if (!handler) {
    return NextResponse.json({ error: `Unknown staff report: ${reportId}` }, { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const read = (name: string) => searchParams.get(name) || undefined;

  /*
   * Every filter any staff report understands, read once.
   *
   * A key a report does not offer is simply never sent; a key sent to a report
   * that ignores it changes nothing rather than erroring, so a URL pasted from
   * one report into another degrades to the report's defaults.
   */
  const filters: StaffFilters = {
    departmentId: read('departmentId'),
    designationId: read('designationId'),
    groupId: read('groupId'),
    gender: read('gender'),
    status: read('status'),
    bloodGroup: read('bloodGroup'),
    religion: read('religion'),
    maritalStatus: read('maritalStatus'),
    employmentType: read('employmentType'),
    category: read('category'),
    qualification: read('qualification'),
    loginEnabled: read('loginEnabled'),
    reportingHeadId: read('reportingHeadId'),
    month: read('month'),
    joinedFrom: read('joinedFrom'),
    joinedTo: read('joinedTo'),
    bornFrom: read('bornFrom'),
    bornTo: read('bornTo'),
    q: read('q'),
    groupBy: read('groupBy'),
    fields: read('fields'),
    academicSessionId: read('academicSessionId'),
    classId: read('classId'),
    sectionId: read('sectionId'),
    subjectId: read('subjectId'),
    staffId: read('staffId'),
    board: read('board'),
    weekday: read('weekday'),
  };

  try {
    const data = await handler(session.schoolId, filters);
    return NextResponse.json({ data });
  } catch (cause) {
    console.error(`Staff report ${reportId} failed:`, cause);
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : 'Failed to load report data' },
      { status: 500 },
    );
  }
}
