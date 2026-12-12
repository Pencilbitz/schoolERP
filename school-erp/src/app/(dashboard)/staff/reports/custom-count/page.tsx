import type { Metadata } from 'next';

import { StaffReportPage } from '@/features/staff/reports/report-page';

export const metadata: Metadata = { title: 'Custom Staff Count' };

export default function CustomStaffCountPage() {
  return <StaffReportPage reportId="custom-count" />;
}
