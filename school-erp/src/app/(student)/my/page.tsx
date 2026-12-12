import type { Metadata } from 'next';
import Link from 'next/link';

import {
  CalendarClock,
  CalendarDays,
  GraduationCap,
  Megaphone,
  TriangleAlert,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { requireStudentPortal, studentSessionCan } from '@/lib/auth/student-session';
import { PARENT_PAGE_LABELS, type ParentPageKey } from '@/lib/auth/parent-permissions';
import { listHolidays } from '@/features/academic-setup/queries';
import { formatDate } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';

export const metadata: Metadata = { title: 'My portal' };

export default async function StudentPortalHome({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string }>;
}) {
  const session = await requireStudentPortal();
  const { denied } = await searchParams;

  const can = (page: ParentPageKey) => studentSessionCan(session, page);

  const today = schoolToday();
  const nextHoliday =
    session.student && can('parent_calendar')
      ? (await listHolidays()).find((row) => row.end_date >= today)
      : undefined;

  return (
    <div className="space-y-4">
      {/*
        Why a sentence and not a silent absence: a family that has been told
        about a page by another family, or by the school's own letter, will go
        looking for it. "Your school does not show this here" ends that search;
        a missing button does not.
      */}
      {denied && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2.5 text-sm"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
          <span>
            Your school does not show{' '}
            <strong>{PARENT_PAGE_LABELS[denied as ParentPageKey] ?? 'that page'}</strong> in the
            portal. Please contact the office if you need it.
          </span>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            {session.student ? `Welcome, ${session.student.first_name}` : 'Parent/student portal'}
          </CardTitle>
          <CardDescription>
            {session.student
              ? 'Notices, results, leave and the school calendar.'
              : 'No student is linked to this account. Sign in with a parent or student account to see leave requests.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {can('parent_leave') && (
            <Button asChild>
              <Link href="/my/leave">
                <CalendarClock className="size-4" aria-hidden />
                Leave
              </Link>
            </Button>
          )}
          {can('parent_notices') && (
            <Button asChild variant="outline">
              <Link href="/my/notices">
                <Megaphone className="size-4" aria-hidden />
                Notices
              </Link>
            </Button>
          )}
          {can('parent_results') && (
            <Button asChild variant="outline">
              <Link href="/my/results">
                <GraduationCap className="size-4" aria-hidden />
                Results
              </Link>
            </Button>
          )}
          {can('parent_calendar') && (
            <Button asChild variant="outline">
              <Link href="/my/calendar">
                <CalendarDays className="size-4" aria-hidden />
                Calendar
              </Link>
            </Button>
          )}
        </CardContent>
      </Card>

      {nextHoliday && (
        <Card>
          <CardContent className="flex items-center gap-3 pt-5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary-strong">
              <CalendarDays className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="eyebrow">Coming up</p>
              <p className="text-sm font-medium">{nextHoliday.name}</p>
              <p className="text-xs text-muted-foreground">
                {nextHoliday.start_date === nextHoliday.end_date
                  ? formatDate(nextHoliday.start_date)
                  : `${formatDate(nextHoliday.start_date)} – ${formatDate(nextHoliday.end_date)}`}
              </p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
