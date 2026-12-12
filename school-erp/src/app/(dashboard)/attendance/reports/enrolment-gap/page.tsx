import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Biometric Enrolment Gap' };

export default function EnrolmentGapPage() {
  return <AttendanceReportPage reportId="enrolment-gap" />;
}
