import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Staff Late Arrival Report' };

export default function StaffLateArrivalPage() {
  return <AttendanceReportPage reportId="staff-late" />;
}
