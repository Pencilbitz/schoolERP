import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Register Not Marked' };

export default function RegisterNotMarkedPage() {
  return <AttendanceReportPage reportId="unmarked-days" />;
}
