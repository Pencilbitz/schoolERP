'use client';

import { CalendarClock, Loader2 } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { ScheduledMessage } from '@/features/chat/queries';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';

/** `2026-09-16` and `08:00` for two `<input>`s — LOCAL fields, never `toISOString()`, which in IST turns local midnight into yesterday. */
function localDateParts(at: Date): { date: string; time: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
  };
}

/**
 * Turn the two local fields back into a real instant.
 *
 * `new Date('2026-09-16T08:00')` — no zone — is parsed as LOCAL time by every
 * browser, which is exactly what the person picking it meant. Appending a 'Z',
 * or going through `toISOString()` on a date-only value, would move it by the
 * offset and send an IST 8am message at 1:30pm.
 */
function toInstant(date: string, time: string): string | null {
  if (!date || !time) return null;
  const at = new Date(`${date}T${time}`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * Has the chosen moment already been and gone?
 *
 * Module scope, not a method on the component: reading the clock is not a fact
 * about a render, and a component that asks the time while rendering produces a
 * different answer every time React happens to run it.
 */
function isTooSoon(instant: string | null): boolean {
  return instant !== null && new Date(instant).getTime() <= Date.now() + 60_000;
}

/** Tomorrow morning, this evening, Monday — the three a school actually picks. */
function quickPicks(): { label: string; at: Date }[] {
  const now = new Date();

  const laterToday = new Date(now);
  laterToday.setHours(17, 0, 0, 0);

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);

  const monday = new Date(now);
  // 1 = Monday. `|| 7` turns Sunday's 0 into "one day away" rather than seven.
  monday.setDate(now.getDate() + ((8 - (now.getDay() || 7)) % 7 || 7));
  monday.setHours(8, 0, 0, 0);

  return [
    ...(laterToday.getTime() > now.getTime() + 60_000 ? [{ label: 'This evening, 5pm', at: laterToday }] : []),
    { label: 'Tomorrow, 8am', at: tomorrow },
    { label: 'Monday, 8am', at: monday },
  ];
}

/**
 * Write it now, send it later.
 *
 * The message never touches the conversation until the sweeper posts it, so
 * this is genuinely "not sent yet" rather than "sent and hidden" — nobody in
 * the thread, the administrator included, can see it in the meantime.
 */
export function ScheduleDialog({
  open,
  onOpenChange,
  conversationId,
  /** Pre-filled from the composer, so scheduling what you have already typed is one click. */
  initialBody,
  scheduleMessage,
  onScheduled,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
  initialBody: string;
  scheduleMessage: (input: unknown) => Promise<ActionResult<ScheduledMessage[]>>;
  onScheduled: (all: ScheduledMessage[]) => void;
}) {
  const defaults = (() => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(8, 0, 0, 0);
    return localDateParts(tomorrow);
  })();

  const [body, setBody] = useState(initialBody);
  const [date, setDate] = useState(defaults.date);
  const [time, setTime] = useState(defaults.time);
  const [pending, startTransition] = useTransition();

  // Re-seeded whenever the dialog is opened afresh — the composer's contents
  // move on between openings, and a stale draft here would send yesterday's
  // sentence.
  const [seededFor, setSeededFor] = useState(initialBody);
  if (open && seededFor !== initialBody) {
    setSeededFor(initialBody);
    setBody(initialBody);
  }

  const sendAt = toInstant(date, time);
  /**
   * Whether the chosen moment has already been and gone.
   *
   * Decided in the change handlers rather than while rendering: "what time is
   * it" is not a fact about this render, and reading the clock during one
   * makes the component's output depend on when React happened to run it.
   */
  const [tooSoon, setTooSoon] = useState(false);

  function pick(nextDate: string, nextTime: string) {
    setDate(nextDate);
    setTime(nextTime);
    const instant = toInstant(nextDate, nextTime);
    setTooSoon(isTooSoon(instant));
  }

  function submit() {
    if (!sendAt || !body.trim()) return;
    startTransition(async () => {
      const result = await scheduleMessage({ conversationId, body, sendAt });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      onScheduled(result.data);
      onOpenChange(false);
      toast.success(
        `Scheduled for ${new Date(sendAt).toLocaleString('en-IN', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          hour: 'numeric',
          minute: '2-digit',
        })}`,
      );
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader icon={CalendarClock}>
          <DialogTitle>
            Send later
          </DialogTitle>
          <DialogDescription>
            Nobody in this conversation sees it until then — not even an administrator. You can change your mind right
            up to the moment it goes.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="schedule-body">Message</Label>
            <Textarea
              id="schedule-body"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              rows={4}
              placeholder="Write the message…"
              className="resize-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {quickPicks().map((quick) => (
              <button
                key={quick.label}
                type="button"
                onClick={() => {
                  const parts = localDateParts(quick.at);
                  pick(parts.date, parts.time);
                }}
                className="rounded-full border border-border/80 px-2.5 py-1 text-[11px] font-semibold transition-colors hover:border-emerald-500/50 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
              >
                {quick.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="schedule-date">Date</Label>
              <Input
                id="schedule-date"
                type="date"
                value={date}
                onChange={(event) => pick(event.target.value, time)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="schedule-time">Time</Label>
              <Input
                id="schedule-time"
                type="time"
                value={time}
                onChange={(event) => pick(date, event.target.value)}
              />
            </div>
          </div>

          {tooSoon && (
            <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
              That is now, or almost now. Choose a time at least a minute away, or simply send it.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending || !body.trim() || !sendAt || tooSoon}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Schedule
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
