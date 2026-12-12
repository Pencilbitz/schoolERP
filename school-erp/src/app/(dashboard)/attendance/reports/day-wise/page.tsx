import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Day-wise Attendance Report' };

export default function DayWiseAttendancePage() {
  return <AttendanceReportPage reportId="day-wise" />;
}
