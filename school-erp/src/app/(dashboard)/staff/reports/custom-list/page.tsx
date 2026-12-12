import type { Metadata } from 'next';

import { StaffReportPage } from '@/features/staff/reports/report-page';

export const metadata: Metadata = { title: 'Custom Staff List' };

export default function CustomStaffListPage() {
  return <StaffReportPage reportId="custom-list" />;
}
