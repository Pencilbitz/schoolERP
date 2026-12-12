import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Staff Attendance Summary' };

export default function StaffAttendanceSummaryPage() {
  return <AttendanceReportPage reportId="staff-summary" />;
}
