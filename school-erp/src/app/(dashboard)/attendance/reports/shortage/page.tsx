import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Attendance Shortage Report' };

export default function AttendanceShortagePage() {
  return <AttendanceReportPage reportId="shortage" />;
}
