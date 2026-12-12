'use client';

import { GraduationCap, UsersRound } from '@/components/icon-set';
import { useState } from 'react';

import type { CustomStatus } from '@/features/attendance/status-types';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

import { AttendanceRegister } from './attendance-register';
import { StaffMarkPanel } from './staff-mark';

/**
 * One screen for marking a day, whoever is being marked.
 *
 * The two registers were two routes with two layouts, and the person filling
 * them in is very often the same person on the same morning — the office marks
 * the staffroom at nine and covers 6-B at nine-fifteen. Splitting them across
 * the sidebar made that two journeys and two mental models for one act.
 *
 * The date VALUE lives up here rather than inside either panel, because it is
 * the one thing both are answering about — switching to the staffroom to check
 * who is in before marking a class should not silently jump you back to today.
 * The date CONTROL sits inside each panel, because the calendar's dots describe
 * a particular register's month, and only the panel knows which register that
 * is.
 */

type Tab = 'students' | 'staff';

export function MarkAttendance({
  sessionId,
  sessionName,
  classes,
  sectionsByClass,
  canEditStudents,
  showStaff,
  canEditStaff,
  today,
  initialClass,
  initialSection,
  studentStatusTypes,
  staffStatusTypes,
}: {
  sessionId: string;
  sessionName: string;
  classes: string[];
  sectionsByClass: Record<string, string[]>;
  canEditStudents: boolean;
  /** Whether this role may see the staffroom at all — `staff`, not `attendance`. */
  showStaff: boolean;
  canEditStaff: boolean;
  /** The school's today, resolved on the server so the first paint agrees with it. */
  today: string;
  /**
   * The class the student register opens on, from `?class=`/`?section=` and
   * already checked against this year's classes by the page. Null means "the
   * first class", which is what every visit without a link does.
   */
  initialClass?: string | null;
  initialSection?: string | null;
  /** Each register's own statuses from Settings → Attendance (0627). */
  studentStatusTypes: CustomStatus[];
  staffStatusTypes: CustomStatus[];
}) {
  const [tab, setTab] = useState<Tab>('students');
  const [date, setDate] = useState(today);

  const tabs: { value: Tab; label: string; icon: typeof GraduationCap }[] = [
    { value: 'students', label: 'Students', icon: GraduationCap },
    ...(showStaff ? [{ value: 'staff' as const, label: 'Staff', icon: UsersRound }] : []),
  ];

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------------------------ */}
      {/* Whose register                                                      */}
      {/* ------------------------------------------------------------------ */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg border border-border bg-surface/60 p-3">
        <div
          className="inline-flex h-10 items-center gap-1 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-1"
          role="tablist"
          aria-label="Whose attendance"
        >
          {tabs.map((entry) => (
            <button
              key={entry.value}
              type="button"
              role="tab"
              aria-selected={tab === entry.value}
              onClick={() => setTab(entry.value)}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                tab === entry.value
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground',
              )}
            >
              <entry.icon className="size-4" aria-hidden />
              {entry.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">
            Marking{' '}
            <span className="font-medium text-foreground">
              {formatDate(date, 'EEEE, d MMMM yyyy')}
            </span>
            {date === today ? ' — today.' : '.'}
          </p>
          {date !== today && (
            <button
              type="button"
              onClick={() => setDate(today)}
              className="rounded-sm text-sm font-medium text-primary-strong hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Back to today
            </button>
          )}
          <div className="hidden text-right sm:block">
            <p className="eyebrow">Academic year</p>
            <p className="text-sm font-medium">{sessionName}</p>
          </div>
        </div>
      </div>

      {tab === 'students' ? (
        <AttendanceRegister
          sessionId={sessionId}
          classes={classes}
          sectionsByClass={sectionsByClass}
          canEdit={canEditStudents}
          date={date}
          onDateChange={setDate}
          today={today}
          initialClass={initialClass}
          initialSection={initialSection}
          statusTypes={studentStatusTypes}
        />
      ) : (
        <StaffMarkPanel
          date={date}
          canEdit={canEditStaff}
          onDateChange={setDate}
          today={today}
          statusTypes={staffStatusTypes}
        />
      )}
    </div>
  );
}
