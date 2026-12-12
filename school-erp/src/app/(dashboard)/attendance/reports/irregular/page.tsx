import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Irregular Attendance Report' };

export default function IrregularAttendancePage() {
  return <AttendanceReportPage reportId="irregular" />;
}
