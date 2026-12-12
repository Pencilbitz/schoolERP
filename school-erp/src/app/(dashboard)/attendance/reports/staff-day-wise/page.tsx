import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Staff Day-wise Attendance' };

export default function StaffDayWiseAttendancePage() {
  return <AttendanceReportPage reportId="staff-day-wise" />;
}
