import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Full Attendance Roll of Honour' };

export default function FullAttendancePage() {
  return <AttendanceReportPage reportId="perfect-attendance" />;
}
