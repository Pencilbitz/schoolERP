import type { Metadata } from 'next';

import { StaffReportPage } from '@/features/staff/reports/report-page';

export const metadata: Metadata = { title: 'Staff Custom Report' };

export default function StaffCustomReportPage() {
  return <StaffReportPage reportId="custom-report" />;
}
