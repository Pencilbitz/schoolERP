'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { saveAttendanceReportSchedule } from '@/features/attendance/actions';
import type { AttendanceReportSchedule } from '@/features/attendance/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * "Email me this report every month" — a settings row, not a wizard.
 *
 * Recipients are a textarea rather than a tag input: one school configures
 * this once and rarely returns to it, so the extra weight of a proper
 * multi-select component buys almost nothing. Splitting on commas AND
 * newlines means pasting a column out of a spreadsheet works as well as
 * typing a list by hand.
 *
 * Delivery itself depends on something outside this app calling
 * `/api/attendance/report-dispatch` on a schedule — same operational
 * dependency `/api/communication/dispatch` already has. Saving this form only
 * records the intent; it does not, by itself, make anything arrive.
 */
export function ReportScheduleForm({ initial }: { initial: AttendanceReportSchedule }) {
  const [recipientsText, setRecipientsText] = useState(initial.recipients.join('\n'));
  const [dayOfMonth, setDayOfMonth] = useState(initial.dayOfMonth);
  const [isEnabled, setIsEnabled] = useState(initial.isEnabled);
  const [pending, startTransition] = useTransition();

  function submit() {
    const recipients = recipientsText
      .split(/[,\n]/)
      .map((value) => value.trim())
      .filter(Boolean);

    startTransition(() => {
      void saveAttendanceReportSchedule({
        recipients,
        day_of_month: dayOfMonth,
        is_enabled: isEnabled,
      }).then((result) => toastResult(result, 'Schedule saved'));
    });
  }

  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <Label htmlFor="attendance-schedule-enabled">Email this report monthly</Label>
          <p className="text-xs text-muted-foreground">
            Sent for the month that just closed, once a day after the {dayOfMonth}
            {dayOfMonth === 1 ? 'st' : dayOfMonth === 2 ? 'nd' : dayOfMonth === 3 ? 'rd' : 'th'}.
          </p>
        </div>
        <Switch id="attendance-schedule-enabled" checked={isEnabled} onCheckedChange={setIsEnabled} />
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <div className="space-y-1.5">
          <Label htmlFor="attendance-schedule-recipients">Recipients</Label>
          <Textarea
            id="attendance-schedule-recipients"
            value={recipientsText}
            onChange={(event) => setRecipientsText(event.target.value)}
            placeholder="principal@school.edu, admin@school.edu"
            rows={3}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="attendance-schedule-day">Day of month</Label>
          <Input
            id="attendance-schedule-day"
            type="number"
            min={1}
            max={28}
            value={dayOfMonth}
            onChange={(event) => setDayOfMonth(Number(event.target.value) || 1)}
          />
        </div>
      </div>

      {initial.lastSentMonth && (
        <p className="text-xs text-muted-foreground">Last sent for {initial.lastSentMonth}.</p>
      )}

      <Button type="button" size="sm" onClick={submit} disabled={pending}>
        Save schedule
      </Button>
    </div>
  );
}
