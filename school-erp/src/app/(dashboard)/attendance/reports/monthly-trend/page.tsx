import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Month-wise Attendance Trend' };

export default function MonthlyAttendanceTrendPage() {
  return <AttendanceReportPage reportId="monthly-trend" />;
}
