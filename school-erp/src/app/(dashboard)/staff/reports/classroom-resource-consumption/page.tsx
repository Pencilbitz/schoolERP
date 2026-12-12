import type { Metadata } from 'next';

import { StaffReportPage } from '@/features/staff/reports/report-page';

export const metadata: Metadata = { title: 'Classroom Resource Consumption' };

export default function ClassroomResourceConsumptionPage() {
  return <StaffReportPage reportId="classroom-resource-consumption" />;
}
