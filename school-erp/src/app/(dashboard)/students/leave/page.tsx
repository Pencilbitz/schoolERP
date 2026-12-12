import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getStudentLeaveOverview } from '@/features/student-leave/queries';
import { dayCount, leaveDateRange } from '@/features/student-leave/leave-display';
import { LeaveStatusChip } from '@/features/student-leave/leave-request-list';
import { formatRelative } from '@/lib/format';
import { CalendarDays, CheckCheck, ClipboardList, ShieldCheck, Users, XCircle } from '@/components/icons';

export const metadata: Metadata = { title: 'Student leave' };

export default async function StudentLeavePage() {
  await requirePage('student_leave');
  const supabase = await createClient();

  const overview = await getStudentLeaveOverview(supabase);

  return (
    <>
      <PageHeader
        title="Student leave"
        description="Leave applied for by families, decided by each section's class teacher."
        actions={
          <Button asChild size="sm">
            <Link href="/students/leave/approvals">
              <ShieldCheck className="size-4" aria-hidden />
              {overview.pending > 0 ? `Decide ${overview.pending} waiting` : 'Approvals'}
            </Link>
          </Button>
        }
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard
          index={0}
          label="Waiting for a decision"
          value={overview.pending}
          hint={overview.pending === 0 ? 'The queue is clear' : 'Across every section'}
          icon={ClipboardList}
          tone="warning"
        />
        <StatCard
          index={1}
          label="Approved this month"
          value={overview.approvedThisMonth}
          hint="Attendance marked as leave"
          icon={CheckCheck}
          tone="success"
        />
        <StatCard
          index={2}
          label="Refused this month"
          value={overview.rejectedThisMonth}
          icon={XCircle}
          tone="destructive"
        />
        <StatCard
          index={3}
          label="Active students"
          value={overview.studentCount}
          hint="Anyone a family can apply for"
          icon={Users}
          tone="primary"
        />
      </section>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CalendarDays className="size-4" aria-hidden />
            Latest requests
          </CardTitle>
          <CardDescription>
            The ten most recent requests across the school, whatever their status.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {overview.recent.length === 0 ? (
            <EmptyState
              title="No leave requests yet"
              description="Requests come here when a family applies from the parent portal, or when the office enters one on a student's record."
              className="py-8"
            />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table className="min-w-[42rem]">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Student</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Dates</TableHead>
                    <TableHead className="hidden sm:table-cell">Applied</TableHead>
                    <TableHead className="text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overview.recent.map((request) => (
                    <TableRow key={request.id}>
                      <TableCell className="py-3">
                        <p className="font-medium">{request.student_name}</p>
                        {request.student_class && (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {request.student_class}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="py-3">{request.leave_type}</TableCell>
                      <TableCell className="py-3">
                        <p className="whitespace-nowrap">
                          {leaveDateRange(request.start_date, request.end_date)}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {dayCount(request.days)}
                        </p>
                      </TableCell>
                      <TableCell className="hidden py-3 text-muted-foreground sm:table-cell">
                        {formatRelative(request.created_at)}
                      </TableCell>
                      <TableCell className="py-3 text-right">
                        <LeaveStatusChip status={request.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
