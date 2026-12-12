import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Class Attendance Summary' };

export default function ClassAttendanceSummaryPage() {
  return <AttendanceReportPage reportId="class-summary" />;
}
