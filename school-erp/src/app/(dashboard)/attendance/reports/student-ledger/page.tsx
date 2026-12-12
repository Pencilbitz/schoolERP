import type { Metadata } from 'next';

import { AttendanceReportPage } from '@/features/attendance/reporting/report-page';

export const metadata: Metadata = { title: 'Student Attendance Ledger' };

export default function StudentAttendanceLedgerPage() {
  return <AttendanceReportPage reportId="student-ledger" />;
}
