import type { Metadata } from 'next';

import { StaffReportPage } from '@/features/staff/reports/report-page';

export const metadata: Metadata = { title: 'Staff Birthday Report' };

export default function StaffBirthdayPage() {
  return <StaffReportPage reportId="birthday" />;
}
