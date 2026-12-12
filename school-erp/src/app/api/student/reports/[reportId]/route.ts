import { NextRequest, NextResponse } from 'next/server';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import {
  getStudentReportByReportKey,
  getClassWiseCountReportData,
  getCustomStudentCountReportData,
  getStudentCountTallyReportData,
  getStudentCountMonthlyReportData,
  getBehaviorIncidentReportData,
  getStudentRemarkScoresReportData,
  getAdmissionSummaryReportData,
  getExitTcReportData,
  getCustomStudentFilterReportData,
  getBirthdayCalendarReportData,
  getSiblingMappingReportData,
  getDocumentComplianceReportData,
  getPortalActivityReportData,
  getStudentCustomReportBuilderData,
} from '@/features/students/reports/queries';

function getFallbackReportMeta(reportId: string) {
  const map: Record<string, { queryType: string; title: string }> = {
    'class-wise-count-report': { queryType: 'class_wise_count', title: 'Class Wise Count Report' },
    '1.1': { queryType: 'class_wise_count', title: 'Class Wise Count Report' },
    'custom-student-count-report': { queryType: 'custom_count', title: 'Custom Student Count Report' },
    '1.2': { queryType: 'custom_count', title: 'Custom Student Count Report' },
    'student-count-tally-report': { queryType: 'count_tally', title: 'Student Count Tally Report' },
    '1.3': { queryType: 'count_tally', title: 'Student Count Tally Report' },
    'student-count-monthly-report': { queryType: 'monthly_count', title: 'Student Count Monthly Report' },
    '1.4': { queryType: 'monthly_count', title: 'Student Count Monthly Report' },
    'incident-penalty-report': { queryType: 'incident_penalty', title: 'Incident Penalty Report' },
    '2.1': { queryType: 'incident_penalty', title: 'Incident Penalty Report' },
    'student-remark-scores-report': { queryType: 'remark_scores', title: 'Student Remark Scores Report' },
    '2.2': { queryType: 'remark_scores', title: 'Student Remark Scores Report' },
    'admission-summary-report': { queryType: 'admission_summary', title: 'Admission Summary Report' },
    '3.1': { queryType: 'admission_summary', title: 'Admission Summary Report' },
    'exit-tc-report': { queryType: 'exit_tc', title: 'Exit & TC Status Report' },
    '3.2': { queryType: 'exit_tc', title: 'Exit & TC Status Report' },
    'custom-student-filter-report': { queryType: 'custom_filter', title: 'Custom Student List Report' },
    '4.1': { queryType: 'custom_filter', title: 'Custom Student List Report' },
    'student-custom-report': { queryType: 'student_custom_report', title: 'Student Custom Report' },
    '4.2': { queryType: 'student_custom_report', title: 'Student Custom Report' },
    'birthday-calendar-report': { queryType: 'birthday_calendar', title: 'Upcoming Birthday Report' },
    '5.1': { queryType: 'birthday_calendar', title: 'Upcoming Birthday Report' },
    'sibling-directory-report': { queryType: 'sibling_mapping', title: 'Sibling Mapping Report' },
    '5.2': { queryType: 'sibling_mapping', title: 'Sibling Mapping Report' },
    'document-compliance-report': { queryType: 'document_compliance', title: 'Document Compliance Report' },
    '6.1': { queryType: 'document_compliance', title: 'Document Compliance Report' },
    'portal-activity-report': { queryType: 'portal_activity', title: 'Student Portal Access Log' },
    '7.1': { queryType: 'portal_activity', title: 'Student Portal Access Log' },
  };

  return map[reportId] || { queryType: 'class_wise_count', title: 'Student Report' };
}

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
  if (!can({ role: session.role, permissions: session.permissions }, 'students')) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const classFilter = searchParams.get('class') || 'ALL';
  const sectionFilter = searchParams.get('section') || 'ALL';
  const academicSessionId = searchParams.get('academicSessionId') || 'ALL';
  const startDate = searchParams.get('startDate') || undefined;
  const endDate = searchParams.get('endDate') || undefined;
  const month = searchParams.get('month') || 'ALL';
  const incidentType = searchParams.get('incidentType') || 'ALL';
  const documentStatus = searchParams.get('documentStatus') || 'ALL';

  /*
   * Everything else a report may filter on, in one object.
   *
   * Read once here rather than as ten more positional arguments per call: the
   * query functions ignore any key they do not offer a control for, so a link
   * carrying `gender=F` to a report that has no gender filter changes nothing
   * rather than erroring.
   */
  const extra = {
    status: searchParams.get('studentStatus') || undefined,
    gender: searchParams.get('gender') || undefined,
    bloodGroup: searchParams.get('bloodGroup') || undefined,
    religion: searchParams.get('religion') || undefined,
    houseId: searchParams.get('house') || undefined,
    admittedFrom: searchParams.get('admittedFrom') || undefined,
    admittedTo: searchParams.get('admittedTo') || undefined,
    severity: searchParams.get('severity') || undefined,
    recordStatus: searchParams.get('recordStatus') || undefined,
    exitReason: searchParams.get('exitReason') || undefined,
  };

  const { reportId } = await params;

  try {
    // 1. Find the report in student_reports catalog table in Supabase
    let queryType = 'class_wise_count';
    let reportTitle = 'Student Report';

    try {
      const reportMeta = await getStudentReportByReportKey(reportId);
      if (reportMeta) {
        queryType = reportMeta.query_type || 'class_wise_count';
        reportTitle = reportMeta.title;
      } else {
        const fallback = getFallbackReportMeta(reportId);
        queryType = fallback.queryType;
        reportTitle = fallback.title;
      }
    } catch (e) {
      console.warn('Database student_reports lookup failed, using fallback mappings:', e);
      const fallback = getFallbackReportMeta(reportId);
      queryType = fallback.queryType;
      reportTitle = fallback.title;
    }

    // 2. Dispatch to specific calculator based on query_type
    let data;

    switch (queryType) {
      case 'class_wise_count':
        data = await getClassWiseCountReportData(session.schoolId, classFilter, sectionFilter, academicSessionId, extra);
        break;

      case 'custom_count':
        data = await getCustomStudentCountReportData(session.schoolId, classFilter, sectionFilter, academicSessionId, extra);
        break;

      case 'count_tally':
        data = await getStudentCountTallyReportData(session.schoolId, classFilter, sectionFilter, academicSessionId, extra);
        break;

      case 'monthly_count':
        data = await getStudentCountMonthlyReportData(session.schoolId, classFilter, sectionFilter, academicSessionId, extra);
        break;

      case 'incident_penalty':
        data = await getBehaviorIncidentReportData(
          session.schoolId, 
          classFilter, 
          sectionFilter, 
          academicSessionId,
          incidentType,
          startDate,
          endDate,
          extra
        );
        break;

      case 'remark_scores':
        data = await getStudentRemarkScoresReportData(
          session.schoolId, 
          classFilter, 
          sectionFilter, 
          academicSessionId,
          incidentType,
          startDate,
          endDate,
          extra
        );
        break;

      case 'admission_summary':
        data = await getAdmissionSummaryReportData(
          session.schoolId, 
          classFilter, 
          sectionFilter, 
          academicSessionId,
          startDate,
          endDate,
          extra
        );
        break;

      case 'exit_tc':
        data = await getExitTcReportData(
          session.schoolId, 
          classFilter, 
          sectionFilter, 
          academicSessionId,
          startDate,
          endDate,
          extra
        );
        break;

      case 'custom_filter':
        data = await getCustomStudentFilterReportData(session.schoolId, classFilter, sectionFilter, academicSessionId, extra);
        break;

      case 'student_custom_report':
        const statusFilter = searchParams.get('status') || 'active';
        const genderFilter = searchParams.get('gender') || 'ALL';
        const fieldsParam = searchParams.get('fields') || '';
        const searchQuery = searchParams.get('q') || '';
        data = await getStudentCustomReportBuilderData(
          session.schoolId,
          classFilter,
          sectionFilter,
          academicSessionId,
          statusFilter,
          genderFilter,
          fieldsParam,
          searchQuery
        );
        break;

      case 'birthday_calendar':
        data = await getBirthdayCalendarReportData(
          session.schoolId, 
          classFilter, 
          sectionFilter, 
          month,
          startDate,
          endDate,
          extra
        );
        break;

      case 'sibling_mapping':
        data = await getSiblingMappingReportData(session.schoolId, classFilter, sectionFilter, extra);
        break;

      case 'document_compliance':
        data = await getDocumentComplianceReportData(
          session.schoolId, 
          classFilter, 
          sectionFilter, 
          academicSessionId,
          documentStatus,
          extra
        );
        break;

      case 'portal_activity':
        data = await getPortalActivityReportData(session.schoolId, classFilter, sectionFilter, academicSessionId, extra);
        break;

      default:
        data = await getClassWiseCountReportData(session.schoolId, classFilter, sectionFilter, academicSessionId, extra);
        break;
    }

    return NextResponse.json({
      success: true,
      data,
      reportTitle,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
