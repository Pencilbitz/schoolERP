'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Check, Loader2, RefreshCw } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { generateLeaveBalances, saveLeaveSettings } from '@/features/leave/actions';
import { MONTH_NAMES, leaveYearLabel } from '@/features/leave/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { LeaveSettingsRow } from '@/types/database';

/** The three positions a closure can sit in, relative to a leave request. */
const HOLIDAY_RULES = [
  {
    key: 'holiday_preceding_leave' as const,
    label: 'A holiday immediately before the leave',
    hint: 'The closure running up to the first day applied for, meaning days no one asked for.',
  },
  {
    key: 'holiday_between_leave' as const,
    label: 'A holiday falling between leave days',
    hint: 'The old sandwich rule: Friday to Monday costs four days rather than two.',
  },
  {
    key: 'holiday_succeeding_leave' as const,
    label: 'A holiday immediately after the leave',
    hint: 'The closure starting the day after the last day applied for.',
  },
];

/** The two loss-of-pay switches, each with the type it needs named. */
const LWP_RULES = [
  {
    on: 'allow_without_balance' as const,
    type: 'lwp_leave_type_id' as const,
    label: 'Allow an application the balance cannot cover',
    hint: 'The days covered by the entitlement are charged to it, and the rest are recorded as unpaid. If this is off, the request is refused.',
  },
  {
    on: 'between_holidays_as_lwp' as const,
    type: 'between_holidays_lwp_type_id' as const,
    label: 'Leave bridging two closures is unpaid',
    hint: 'A request with a school closure on both sides of it is unpaid in full, including those closures.',
  },
];

const HOLIDAY_ANSWERS = [
  { value: 'holiday' as const, label: 'Holiday' },
  { value: 'leave' as const, label: 'Leave' },
  { value: 'absent' as const, label: 'Absent' },
];

export interface RulesPanelProps {
  settings: LeaveSettingsRow | null;
  /** The school's leave types, so one of them can be named as unpaid. */
  types: { id: string; name: string; isPaid: boolean }[];
  currentYear: number;
  canEdit: boolean;
}

/**
 * The leave year, the sandwich rule, and who is told when somebody applies.
 *
 * Its own tab because all three are set once, at the start, and then left
 * alone — and because the start month in particular is destructive to change
 * afterwards: it decides which leave year an existing balance belongs to, so
 * moving it re-labels every row already written.
 */
export function LeaveRulesPanel({ settings: stored, types, currentYear, canEdit }: RulesPanelProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [settings, setSettings] = useState({
    leave_year_start_month: stored?.leave_year_start_month ?? 4,
    leave_year_start_day: stored?.leave_year_start_day ?? 1,
    leave_year_end_month: stored?.leave_year_end_month ?? null,
    leave_year_end_day: stored?.leave_year_end_day ?? null,
    sandwich_rule: stored?.sandwich_rule ?? false,
    holiday_preceding_leave: stored?.holiday_preceding_leave ?? 'holiday',
    holiday_succeeding_leave: stored?.holiday_succeeding_leave ?? 'holiday',
    holiday_between_leave: stored?.holiday_between_leave ?? 'holiday',
    allow_without_balance: stored?.allow_without_balance ?? false,
    lwp_leave_type_id: stored?.lwp_leave_type_id ?? '',
    between_holidays_as_lwp: stored?.between_holidays_as_lwp ?? false,
    between_holidays_lwp_type_id: stored?.between_holidays_lwp_type_id ?? '',
    notify_head_on_apply: stored?.notify_head_on_apply ?? true,
    notify_hr_on_apply: stored?.notify_hr_on_apply ?? false,
  });

  /**
   * The window those four numbers actually describe.
   *
   * Computed here as well as in `leave_year_bounds` — which is a copy, and
   * copies drift — because the alternative is asking a person to set a leave
   * calendar by four dropdowns and find out what they chose only after saving
   * and reloading. The database remains the authority; this is a preview of
   * it, and it is derived by the same rule: the named closing day in whichever
   * year puts it after the open, or one year less a day when none is named.
   */
  const window = useMemo(() => {
    const opens = clampedDate(
      currentYear,
      settings.leave_year_start_month,
      settings.leave_year_start_day,
    );

    if (settings.leave_year_end_month == null || settings.leave_year_end_day == null) {
      const derived = new Date(opens);
      derived.setFullYear(derived.getFullYear() + 1);
      derived.setDate(derived.getDate() - 1);
      return { opens, closes: derived, explicit: false };
    }

    const sameYear = clampedDate(
      currentYear,
      settings.leave_year_end_month,
      settings.leave_year_end_day,
    );
    const closes =
      sameYear > opens
        ? sameYear
        : clampedDate(currentYear + 1, settings.leave_year_end_month, settings.leave_year_end_day);

    return { opens, closes, explicit: true };
  }, [
    currentYear,
    settings.leave_year_start_month,
    settings.leave_year_start_day,
    settings.leave_year_end_month,
    settings.leave_year_end_day,
  ]);

  /**
   * A close that is not the day before the next open leaves days in no leave
   * year at all — or in two. The database allows it, because a school may
   * genuinely be describing a break; the screen says so, because far more often
   * it is a typo in one of two dropdowns.
   */
  const nextOpens = useMemo(() => {
    const next = new Date(window.opens);
    next.setFullYear(next.getFullYear() + 1);
    return next;
  }, [window.opens]);

  const gapDays = Math.round(
    (nextOpens.getTime() - window.closes.getTime()) / 86_400_000,
  ) - 1;

  function run(action: () => Promise<unknown>, message: string) {
    startTransition(async () => {
      const result = (await action()) as Parameters<typeof toastResult>[0];
      if (toastResult(result, message) !== undefined) router.refresh();
    });
  }

  const label = leaveYearLabel(currentYear, settings.leave_year_start_month);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Leave year and rules</CardTitle>
        <CardDescription>
          A leave year is named by the year it opens in. Changing the start month changes which year
          existing balances belong to, so set it once, before generating anything.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>The leave calendar opens on</Label>
              <div className="flex gap-2">
                <Select
                  value={String(settings.leave_year_start_day)}
                  disabled={!canEdit}
                  onValueChange={(value) =>
                    setSettings((prev) => ({ ...prev, leave_year_start_day: Number(value) }))
                  }
                >
                  <SelectTrigger className="w-24">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {/* 1-28 only: an opening day of the 30th has no 30th in
                        February, and clamping it would move the year on by a
                        month once in twelve. */}
                    {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => (
                      <SelectItem key={day} value={String(day)}>
                        {day}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={String(settings.leave_year_start_month)}
                  disabled={!canEdit}
                  onValueChange={(value) =>
                    setSettings((prev) => ({ ...prev, leave_year_start_month: Number(value) }))
                  }
                >
                  <SelectTrigger className="flex-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MONTH_NAMES.map((month, index) => (
                      <SelectItem key={month} value={String(index + 1)}>
                        {month}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>and closes on</Label>
              <div className="flex gap-2">
                <Select
                  value={settings.leave_year_end_day == null ? 'auto' : String(settings.leave_year_end_day)}
                  disabled={!canEdit}
                  onValueChange={(value) =>
                    setSettings((prev) => ({
                      ...prev,
                      leave_year_end_day: value === 'auto' ? null : Number(value),
                      // A day with no month names no date. Choosing one seeds
                      // the month with the derived close, which is the answer
                      // being adjusted rather than a blank to fill in.
                      leave_year_end_month:
                        value === 'auto'
                          ? null
                          : (prev.leave_year_end_month ??
                            ((prev.leave_year_start_month + 10) % 12) + 1),
                    }))
                  }
                >
                  <SelectTrigger className="w-24">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Auto</SelectItem>
                    {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => (
                      <SelectItem key={day} value={String(day)}>
                        {day}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={
                    settings.leave_year_end_month == null
                      ? 'auto'
                      : String(settings.leave_year_end_month)
                  }
                  disabled={!canEdit || settings.leave_year_end_day == null}
                  onValueChange={(value) =>
                    setSettings((prev) => ({
                      ...prev,
                      leave_year_end_month: value === 'auto' ? null : Number(value),
                      leave_year_end_day: value === 'auto' ? null : prev.leave_year_end_day,
                    }))
                  }
                >
                  <SelectTrigger className="flex-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">A year less a day later</SelectItem>
                    {MONTH_NAMES.map((month, index) => (
                      <SelectItem key={month} value={String(index + 1)}>
                        {month}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="rounded-lg border bg-muted/40 px-3 py-2">
              <p className="text-sm font-medium">
                {label}: {formatDate(toISO(window.opens))} – {formatDate(toISO(window.closes))}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {window.explicit
                  ? 'Set outright. Balances, the calendar grid and every quota are worked out against these two dates.'
                  : 'Derived from the opening date. Name a closing day above to set it outright.'}
              </p>
              {gapDays !== 0 && (
                <p className="mt-1 text-xs text-warning-foreground">
                  {gapDays > 0
                    ? `${gapDays} day(s) fall between this close and the next open — leave taken then belongs to no leave year.`
                    : `This close overlaps the next open by ${Math.abs(gapDays)} day(s).`}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-3">
            {/*
              * Three questions, not one checkbox.
              *
              * The sandwich rule answered only the middle one, and only as
              * yes/no. A closure BEFORE somebody's leave and a closure AFTER it
              * are different situations from a weekend caught between two leave
              * days, and most schools answer them differently — which the old
              * single switch made impossible to say.
              */}
            <div className="space-y-3 rounded-lg border p-3">
              <div>
                <p className="text-sm font-medium">Holidays beside leave</p>
                <p className="text-xs text-muted-foreground">
                  A school closure next to somebody&rsquo;s leave is treated one of three ways:
                  free, charged to their balance, or an absence charged to
                  neither.
                </p>
              </div>

              {HOLIDAY_RULES.map(({ key, label, hint }) => (
                <div key={key} className="space-y-1.5">
                  <Label className="text-sm font-normal">{label}</Label>
                  <p className="text-xs text-muted-foreground">{hint}</p>
                  <div className="flex flex-wrap gap-1">
                    {HOLIDAY_ANSWERS.map((answer) => (
                      <Button
                        key={answer.value}
                        type="button"
                        size="sm"
                        variant={settings[key] === answer.value ? 'default' : 'outline'}
                        disabled={!canEdit}
                        onClick={() => setSettings((prev) => ({ ...prev, [key]: answer.value }))}
                      >
                        {answer.label}
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/*
              * Loss of pay.
              *
              * Two switches, each needing a leave type named before it can act:
              * a school that has not said which of its types means "unpaid" has
              * not finished saying this, and 0520's RPC treats an unset type as
              * the switch being off rather than guessing between "Loss of Pay"
              * and "Leave Without Pay".
              */}
            <div className="space-y-3 rounded-lg border p-3">
              <div>
                <p className="text-sm font-medium">When the balance runs out</p>
                <p className="text-xs text-muted-foreground">
                  Either the request is refused, or the days the balance cannot cover are marked
                  unpaid.
                </p>
              </div>

              {LWP_RULES.map(({ on, type, label, hint }) => (
                <div key={on} className="space-y-2">
                  <div className="flex items-start gap-3">
                    <Checkbox
                      id={`lv-${on}`}
                      checked={Boolean(settings[on])}
                      disabled={!canEdit}
                      onCheckedChange={(next) =>
                        setSettings((prev) => ({ ...prev, [on]: Boolean(next) }))
                      }
                      className="mt-0.5"
                    />
                    <div className="space-y-0.5 leading-none">
                      <Label htmlFor={`lv-${on}`} className="cursor-pointer">
                        {label}
                      </Label>
                      <p className="text-xs text-muted-foreground">{hint}</p>
                    </div>
                  </div>

                  {settings[on] && (
                    <div className="ml-7 grid max-w-sm gap-1.5">
                      <Label className="text-xs">Leave type counted as unpaid</Label>
                      <Select
                        value={String(settings[type] ?? '')}
                        onValueChange={(next) =>
                          setSettings((prev) => ({ ...prev, [type]: next }))
                        }
                        disabled={!canEdit}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Choose a leave type">
                            {types.find((row) => row.id === settings[type])?.name}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {types.map((row) => (
                            <SelectItem key={row.id} value={row.id}>
                              {row.name}
                              {row.isPaid ? ' — paid' : ''}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {!settings[type] && (
                        <p className="text-xs text-warning-foreground">
                          Until a type is chosen this switch does nothing.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex items-start gap-3">
              <Checkbox
                id="lv-notify-head"
                checked={settings.notify_head_on_apply}
                disabled={!canEdit}
                onCheckedChange={(next) =>
                  setSettings((prev) => ({ ...prev, notify_head_on_apply: Boolean(next) }))
                }
                className="mt-0.5"
              />
              <Label htmlFor="lv-notify-head" className="cursor-pointer leading-none">
                Notify the approver when someone applies
              </Label>
            </div>

            {/*
              This one was saved and never asked for: `notify_hr_on_apply` is in
              the settings schema and written by `saveLeaveSettings`, but the
              card offered no control for it, so a school could not turn it on
              and the field only ever held its default.
            */}
            <div className="flex items-start gap-3">
              <Checkbox
                id="lv-notify-hr"
                checked={settings.notify_hr_on_apply}
                disabled={!canEdit}
                onCheckedChange={(next) =>
                  setSettings((prev) => ({ ...prev, notify_hr_on_apply: Boolean(next) }))
                }
                className="mt-0.5"
              />
              <div className="space-y-0.5 leading-none">
                <Label htmlFor="lv-notify-hr" className="cursor-pointer">
                  Notify HR as well
                </Label>
                <p className="text-xs text-muted-foreground">
                  A second copy to the HR desk, on top of whoever the chain resolves to.
                </p>
              </div>
            </div>
          </div>
        </div>

        {canEdit && (
          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Button
              disabled={pending}
              onClick={() => run(() => saveLeaveSettings(settings), 'Leave settings saved.')}
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Check className="size-4" aria-hidden />
              )}
              Save rules
            </Button>

            {/*
              Regenerating is safe to repeat: it writes `entitled` and
              `carried_forward` only, so leave already taken is never disturbed.
              That is what makes this a button rather than a scheduled job
              nobody can see the effect of.
            */}
            <Button
              variant="outline"
              disabled={pending}
              onClick={() =>
                run(
                  () => generateLeaveBalances(currentYear),
                  `Balances regenerated for ${label}.`,
                )
              }
            >
              <RefreshCw className="size-4" aria-hidden />
              Regenerate balances for {label}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * A local date from a year, a month and a day, with the day clamped to the
 * month — the browser's half of `public.clamped_date`. `new Date(2027, 1, 31)`
 * silently rolls into March; every date on this screen is built from a
 * dropdown, so the roll would show a person a close in a month they did not
 * choose.
 */
function clampedDate(year: number, month: number, day: number): Date {
  const lastOfMonth = new Date(year, month, 0).getDate();
  return new Date(year, month - 1, Math.min(Math.max(day, 1), lastOfMonth));
}

/** `formatDate` takes the ISO string the rest of the app passes around. */
function toISO(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}
