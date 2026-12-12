import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Platform Activity Report' };

export default function TerminalActivityPage() {
  return <AttendanceReportPage reportId="device-activity" />;
}
