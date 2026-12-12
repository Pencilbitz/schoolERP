import type { Metadata } from 'next';

import { StaffReportPage } from '@/features/staff/reports/report-page';

export const metadata: Metadata = { title: 'Staff Joinees Report' };

export default function StaffJoineesPage() {
  return <StaffReportPage reportId="joinees" />;
}
