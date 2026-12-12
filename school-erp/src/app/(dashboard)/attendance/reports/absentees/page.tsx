import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Daily Absentee List' };

export default function DailyAbsenteeListPage() {
  return <AttendanceReportPage reportId="absentees" />;
}
