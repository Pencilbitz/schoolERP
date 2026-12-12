import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Manual vs Biometric Marking' };

export default function SourceMixPage() {
  return <AttendanceReportPage reportId="source-mix" />;
}
