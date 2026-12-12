'use client';

import { CalendarRange, LayoutGrid } from '@/components/icon-set';

import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import type { ClassRecord, SessionRecord } from './types';

/** The sentinel for "every class", since a Radix item may not have an empty value. */
export const ALL_CLASSES = '__all__';

/**
 * Session and class, above either register.
 *
 * The class defaults to *all* rather than to the first one. "Who is still
 * provisional" is a question about a year, and a filter that silently starts on
 * Class 1 answers it wrongly while looking like it answered it.
 *
 * Drawn as a filter bar rather than a card: it is chrome above a list, and a
 * full card gives two dropdowns the same visual weight as the register they
 * are filtering.
 */
export function RegisterFilter({
  idPrefix,
  sessions,
  classes,
  sessionId,
  onSessionChange,
  className,
  onClassChange,
}: {
  idPrefix: string;
  sessions: SessionRecord[];
  classes: ClassRecord[];
  sessionId: string;
  onSessionChange: (value: string) => void;
  className: string;
  onClassChange: (value: string) => void;
}) {
  const sessionClasses = classes.filter((c) => c.academic_session_id === sessionId);

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface/60 p-3 sm:flex-row sm:items-end">
      <div className="min-w-0 flex-1 space-y-1.5">
        <Label
          htmlFor={`${idPrefix}-session`}
          className="flex items-center gap-1.5 text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase"
        >
          <CalendarRange className="size-3.5" aria-hidden />
          Session
        </Label>
        <Select value={sessionId} onValueChange={onSessionChange}>
          <SelectTrigger id={`${idPrefix}-session`} className="w-full bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sessions.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
                {s.is_active ? ' · Active' : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <Label
          htmlFor={`${idPrefix}-class`}
          className="flex items-center gap-1.5 text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase"
        >
          <LayoutGrid className="size-3.5" aria-hidden />
          Class
        </Label>
        <Select value={className} onValueChange={onClassChange}>
          <SelectTrigger id={`${idPrefix}-class`} className="w-full bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_CLASSES}>All classes</SelectItem>
            {sessionClasses.map((c) => (
              <SelectItem key={c.id} value={c.name}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
