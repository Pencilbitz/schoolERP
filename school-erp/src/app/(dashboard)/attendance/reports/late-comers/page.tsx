import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Late Comers Report' };

export default function LateComersPage() {
  return <AttendanceReportPage reportId="late-comers" />;
}
