'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { addDays, differenceInCalendarDays, format, isValid, parseISO } from 'date-fns';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { toast } from 'sonner';

import {
  Ban,
  CalendarDays,
  CalendarRange,
  Check,
  CheckCheck,
  EyeOff,
  Loader2,
  Lock,
  Palmtree,
  Repeat,
  School,
  TriangleAlert,
  Users,
  X,
} from '@/components/icons';
import { DateField, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Calendar, type DayMarker } from '@/components/ui/calendar';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogSection,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form, FormDescription, FormLabel } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { createCalendarEvent, updateCalendarEvent } from '@/features/calendar/actions';
import {
  COLOR_SWATCHES,
  EVENT_TYPES,
  EVENT_TYPE_META,
  MAX_OCCURRENCES,
  RECURRENCE_OPTIONS,
  defaultColorFor,
} from '@/features/calendar/constants';
import {
  byAudience,
  describeWho,
  isWholeSchool,
  judgeEntry,
  leaveDayMap,
  planRemovals,
  removalLabel,
  audiencesMeet,
  nameBookOf,
  overlapping,
  schoolLeaveOn,
  spansByDay,
  skippedSummary,
  type CalendarSpan,
  type Clash,
  type NameBook,
  type Removal,
} from '@/features/calendar/leave-days';
import type { CalendarLookups, CalendarSeries } from '@/features/calendar/queries';
import { expandRecurrence, type Occurrence } from '@/features/calendar/recurrence';
import { calendarEventSchema, type CalendarEventInput } from '@/features/calendar/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { HolidayRecurrence, HolidayType } from '@/types/database';

type DateMode = 'single' | 'range';
type DayKind = 'leave' | 'working';

const ISO = 'yyyy-MM-dd';

/** Quick lengths for a date range, counted inclusively from the first day. */
const QUICK_SPANS = [
  { days: 2, label: '2 days' },
  { days: 3, label: '3 days' },
  { days: 5, label: '5 days' },
  { days: 7, label: '1 week' },
  { days: 14, label: '2 weeks' },
] as const;

/** The dates a form describes, or none while it is half filled in. */
function safeExpand(
  start: string,
  end: string,
  recurrence: HolidayRecurrence,
  until: string | null,
): Occurrence[] {
  if (!start || !end || end < start) return [];
  try {
    return expandRecurrence(start, end, recurrence, until);
  } catch {
    return [];
  }
}

/**
 * Adding one thing to the calendar, or editing it.
 *
 * ── Leave or working day comes first ────────────────────────────────────────
 * It is the question the office actually asks — "is the school shut that
 * day?" — and the answer decides what else the form may say. Either can be for
 * the whole school or for some classes: Grade 10's study leave is leave for
 * Grade 10. The type below it still suggests the answer until somebody picks
 * one themselves, so a school that chooses "Holiday" first gets Leave without a
 * second click.
 *
 * ── Leave and events never share a day for the same classes ─────────────────
 * The rule lives in `leave-days.ts`; this form shows it before Save:
 *
 *  * dates on whole-school leave: the form switches itself to Leave and the
 *    Working day option locks, with the leave named in a banner;
 *  * dates on some classes' leave: those classes are not listed for a
 *    working-day event, and "whole school" is refused until the other classes
 *    are ticked (one button does it);
 *  * leave over working-day events for the same classes: refused, with the
 *    events named, until they are moved or deleted. Classes that have an event
 *    on those dates cannot be ticked for leave.
 *
 * The server refuses the same writes with the same sentences.
 *
 * ── One day or a range ──────────────────────────────────────────────────────
 * Most entries are one day, so that is the default and shows one date. A range
 * shows From and To, a handful of quick lengths, and the month beside them
 * where the first and last day can be clicked — with the leave days marked, so
 * a range can be laid around them rather than discovered to hit one.
 */
export function CalendarEventDialog({
  open,
  onOpenChange,
  series,
  lookups,
  defaultRange,
  defaultKind,
  calendar,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null for a new event. */
  series: CalendarSeries | null;
  lookups: CalendarLookups;
  /** The day, or the days dragged across, if the dialog was opened from the grid. */
  defaultRange?: { start: string; end: string };
  /** Opened from "Add leave": start as leave rather than as a working-day event. */
  defaultKind?: 'leave';
  /** Every date on the calendar, leave and events. The series being edited is left out here. */
  calendar: readonly CalendarSpan[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // The series' own dates never clash with themselves, or an entry could not
  // be moved by a day.
  const spans = useMemo(
    () => calendar.filter((span) => !series || span.seriesId !== series.id),
    [calendar, series],
  );
  const leaveSpans = useMemo(() => spans.filter((span) => span.leave), [spans]);
  const workingSpans = useMemo(() => spans.filter((span) => !span.leave), [spans]);
  const leaveByDay = useMemo(() => leaveDayMap(spans), [spans]);
  const entriesByDay = useMemo(() => spansByDay(spans), [spans]);
  const names = useMemo(() => nameBookOf(lookups), [lookups]);

  const defaults = useMemo<CalendarEventInput>(() => {
    if (series) {
      return {
        name: series.name,
        holiday_type: series.holidayType,
        start_date: series.occurrences[0]?.start_date ?? '',
        end_date: series.occurrences[0]?.end_date ?? '',
        color: series.color,
        closes_school: series.closesSchool,
        recurrence: series.recurrence,
        recurrence_until: series.recurrenceUntil ?? '',
        academic_session_id: series.academicSessionId ?? '',
        description: series.description ?? '',
        class_ids: series.classIds,
        department_ids: series.departmentIds,
      };
    }

    const start = defaultRange?.start ?? '';
    const end = defaultRange?.end ?? start;
    // Opened on a leave day: the only thing that may go there is more leave,
    // so that is what the form starts as.
    const onLeave = start ? schoolLeaveOn(start, end, spans) !== null : false;
    const asLeave = onLeave || defaultKind === 'leave';
    const type: HolidayType = asLeave ? 'holiday' : 'event';

    return {
      name: '',
      holiday_type: type,
      start_date: start,
      end_date: end,
      color: defaultColorFor(type),
      closes_school: asLeave,
      recurrence: 'none',
      recurrence_until: '',
      academic_session_id: lookups.currentSessionId ?? '',
      description: '',
      class_ids: [],
      department_ids: [],
    };
  }, [series, defaultRange, defaultKind, lookups.currentSessionId, spans]);

  const form = useForm<CalendarEventInput>({
    resolver: zodResolver(calendarEventSchema) as unknown as Resolver<CalendarEventInput>,
    defaultValues: defaults,
  });

  const [mode, setModeState] = useState<DateMode>('single');
  /** The same, for the field subscription below, which outlives any one render. */
  const modeRef = useRef<DateMode>('single');
  const setMode = (next: DateMode) => {
    modeRef.current = next;
    setModeState(next);
  };
  /** In range mode: the next click on the month sets the LAST day. */
  const [pickingEnd, setPickingEnd] = useState(false);
  /**
   * Whether the person has made each choice themselves. Until they have, the
   * type suggests Leave or Working day and the reverse — the pattern the leave
   * year's auto-name uses. An existing event's choices are its own already.
   */
  const kindTouched = useRef(false);
  const typeTouched = useRef(false);
  /**
   * The events the person agreed to remove, as the list stood when they ticked
   * the box. A different list — dates moved, classes changed — un-ticks it, so
   * agreeing to clear one PTM never quietly clears whatever is under the next
   * set of dates.
   */
  const [removeKey, setRemoveKey] = useState<string | null>(null);

  // The dialog is kept mounted between openings, so the values have to be put
  // back by hand — otherwise editing one event and then adding a new one opens
  // the form still holding the first one's name.
  useEffect(() => {
    if (!open) return;
    form.reset(defaults);
    const next: DateMode =
      defaults.start_date && defaults.end_date !== defaults.start_date ? 'range' : 'single';
    modeRef.current = next;
    setModeState(next);
    setPickingEnd(false);
    // "Add leave" is the choice made already; a type picked next must not undo it.
    kindTouched.current = Boolean(series) || defaultKind === 'leave';
    typeTouched.current = Boolean(series);
    setRemoveKey(null);
  }, [open, defaults, form, series, defaultKind]);

  /*
   * One day means one day: the last day follows the first. In a range, a first
   * day moved past the last pulls the last day along rather than leaving the
   * form holding a range that runs backwards.
   *
   * A field subscription rather than an effect on the watched value: it fires
   * for an edit to the first day and for nothing else — not for `reset`, which
   * reports no field name — so reopening the dialog can never "correct" the new
   * event's dates against the previous one's.
   */
  useEffect(() => {
    const subscription = form.watch((next, { name }) => {
      if (name !== 'start_date' || !next.start_date) return;
      const first = next.start_date;
      const last = next.end_date ?? '';
      const stale = modeRef.current === 'single' ? last !== first : !last || last < first;
      if (stale) form.setValue('end_date', first, { shouldDirty: true });
    });
    return () => subscription.unsubscribe();
  }, [form]);

  const values = form.watch();
  const start = values.start_date ?? '';
  const end = values.end_date || start;
  const recurrence = (values.recurrence ?? 'none') as HolidayRecurrence;
  const isLeave = Boolean(values.closes_school);
  const typeMeta = EVENT_TYPE_META.get(values.holiday_type as HolidayType);
  const classIds = (values.class_ids ?? []) as string[];
  const departmentIds = (values.department_ids ?? []) as string[];
  const audienceCount = classIds.length + departmentIds.length;

  const occurrences = useMemo(
    () => safeExpand(start, end, recurrence, values.recurrence_until || null),
    [start, end, recurrence, values.recurrence_until],
  );

  const oneOff = recurrence === 'none';
  const entry = { leave: isLeave, repeats: !oneOff, classIds, departmentIds };
  /** The rule's answer for the form as it stands — the same call the server makes. */
  const verdict = judgeEntry(entry, occurrences, spans);
  const kept = verdict.kind === 'ok' ? verdict.kept : [];
  const skipped = verdict.kind === 'ok' ? verdict.skipped : [];

  /** The dates touch whole-school leave and do not repeat: only leave may be saved. */
  const schoolLeave = oneOff && start ? schoolLeaveOn(start, end, spans) : null;
  const lockedToLeave = schoolLeave !== null;

  /**
   * A one-off working-day event: who is on leave somewhere in its dates. Those
   * classes are not offered, and "whole school" is not either while any are.
   */
  const onLeave = byAudience(
    !isLeave && oneOff && start && !lockedToLeave ? overlapping(start, end, leaveSpans) : [],
  );
  const someOnLeave = onLeave.classes.size > 0 || onLeave.departments.size > 0;
  const pickedOnLeave = {
    classIds: classIds.filter((id) => onLeave.classes.has(id)),
    departmentIds: departmentIds.filter((id) => onLeave.departments.has(id)),
  };

  /** Leave: the working-day events already on its dates, by who they are for. */
  const busy = byAudience(
    isLeave
      ? occurrences.flatMap((occurrence) =>
          overlapping(occurrence.start_date, occurrence.end_date, workingSpans),
        )
      : [],
  );
  const eventsInTheWay = verdict.kind === 'events-in-the-way' ? verdict.clashes : [];

  // Refused leave still says how many dates it would have covered.
  const dates = verdict.kind === 'events-in-the-way' ? occurrences.length : kept.length;

  /** Set Leave or Working day, and keep the type consistent with it. */
  function applyKind(kind: DayKind, forced: boolean) {
    const closes = kind === 'leave';
    form.setValue('closes_school', closes, { shouldDirty: true });

    const meta = EVENT_TYPE_META.get(form.getValues('holiday_type') as HolidayType);
    const mismatched = closes ? !meta?.closes : Boolean(meta?.closes);
    if (mismatched && (forced || !typeTouched.current)) {
      const nextType: HolidayType = closes ? 'holiday' : 'event';
      form.setValue('holiday_type', nextType, { shouldDirty: true });
      form.setValue('color', defaultColorFor(nextType), { shouldDirty: true });
    }
  }

  /*
   * Dates moved onto a leave day: only leave may go there, so the form says so
   * by becoming leave — and the banner below names the day and whose it is.
   *
   * The lock is worked out again from the form as it is NOW, not from the
   * render that scheduled this. On the render that opens the dialog, `values`
   * still holds the previous opening's dates (the reset above runs after it),
   * and acting on those would turn a fresh working-day event into leave
   * because the last one was.
   */
  useEffect(() => {
    if (!open) return;
    const current = form.getValues();
    const first = current.start_date ?? '';
    const repeat = (current.recurrence ?? 'none') as HolidayRecurrence;
    if (repeat !== 'none' || current.closes_school) return;
    const clash = first ? schoolLeaveOn(first, current.end_date || first, spans) : null;
    if (clash) applyKind('leave', true);
    // applyKind reads everything it needs from the form at call time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lockedToLeave, spans, form]);

  function chooseKind(kind: DayKind) {
    if (kind === 'working' && lockedToLeave) return;
    kindTouched.current = true;
    applyKind(kind, false);
  }

  /** Changing the type re-suggests the colour, and the kind until one is chosen. */
  function onTypeChange(next: string | null) {
    const meta = EVENT_TYPE_META.get(next as HolidayType);
    if (!meta) return;
    typeTouched.current = true;
    form.setValue('color', meta.color, { shouldDirty: true });

    if (!kindTouched.current && !lockedToLeave) {
      form.setValue('closes_school', meta.closes, { shouldDirty: true });
    }
  }

  function toggleAudience(field: 'class_ids' | 'department_ids', id: string) {
    const current = (form.getValues(field) ?? []) as string[];
    const next = current.includes(id)
      ? current.filter((value) => value !== id)
      : [...current, id];
    form.setValue(field, next, { shouldDirty: true });
  }

  /** Take the classes on leave off a working-day event. */
  function dropOnLeave() {
    form.setValue(
      'class_ids',
      classIds.filter((id) => !onLeave.classes.has(id)),
      { shouldDirty: true },
    );
    form.setValue(
      'department_ids',
      departmentIds.filter((id) => !onLeave.departments.has(id)),
      { shouldDirty: true },
    );
  }

  /** "Whole school" while some are on leave: every class that is not, in one click. */
  function tickEveryoneNotOnLeave() {
    form.setValue(
      'class_ids',
      lookups.classes.map((row) => row.id).filter((id) => !onLeave.classes.has(id)),
      { shouldDirty: true },
    );
  }

  function setRange(nextStart: string, nextEnd: string) {
    form.setValue('start_date', nextStart, { shouldDirty: true, shouldValidate: true });
    form.setValue('end_date', nextEnd, { shouldDirty: true, shouldValidate: true });
  }

  function switchMode(next: DateMode) {
    setMode(next);
    setPickingEnd(next === 'range' && Boolean(start) && end === start);
    if (next === 'single' && start) setRange(start, start);
  }

  /** A click on the month: one day, or the first and then the last of a range. */
  function pickDay(day: Date) {
    const iso = format(day, ISO);
    if (mode === 'single') {
      setRange(iso, iso);
      return;
    }
    if (!pickingEnd || !start || iso < start) {
      setRange(iso, iso);
      setPickingEnd(true);
      return;
    }
    setRange(start, iso);
    setPickingEnd(false);
  }

  function quickSpan(days: number) {
    if (!start) return;
    setRange(start, format(addDays(parseISO(start), days - 1), ISO));
    setPickingEnd(false);
  }

  function submit(values: CalendarEventInput) {
    // Exactly the events the person was shown and agreed to — see `removeKey`.
    const input = {
      ...values,
      remove_event_ids: removeAgreed
        ? removable.map((removal) => removal.clash.span.id).filter((id): id is string => Boolean(id))
        : [],
    };
    startTransition(async () => {
      const result = series
        ? await updateCalendarEvent(series.id, input)
        : await createCalendarEvent(input);

      const written = toastResult(result);
      if (!written) return;

      const left =
        written.skipped > 0
          ? ` ${written.skipped} ${written.skipped === 1 ? 'date was' : 'dates were'} left out because ${written.skipped === 1 ? 'it is' : 'they are'} leave.`
          : '';
      const cleared =
        written.removed.length > 0
          ? ` ${written.removed.length} working-day ${written.removed.length === 1 ? 'event was' : 'events were'} cleared from its dates.`
          : '';
      toast.success(
        (series ? `"${input.name}" updated.` : `"${input.name}" added to the calendar.`) +
          left +
          cleared,
      );
      if (written.removeFailed) toast.warning(written.removeFailed);
      onOpenChange(false);
      router.refresh();
    });
  }

  const repeats = recurrence !== 'none';
  const lock = schoolLeave;
  const audience = { classIds, departmentIds };

  /** Leave over events: what ticking "remove them" would do to each. */
  const removals: Removal[] =
    eventsInTheWay.length > 0 ? planRemovals(audience, occurrences, eventsInTheWay) : [];
  const removable = removals.filter((removal) => removal.kind !== 'manual');
  const manual = removals.filter((removal) => removal.kind === 'manual');
  const clashKey = removals.map((removal) => `${removal.clash.span.id}:${removal.kind}`).join('|');
  const removeAgreed =
    removeKey !== null && removeKey === clashKey && manual.length === 0 && removable.length > 0;

  /** Why Save is off, in the footer where the button is. Null when it may save. */
  const blockReason =
    eventsInTheWay.length > 0 && !removeAgreed
      ? manual.length > 0
        ? `${manual.length === 1 ? 'An event runs' : `${manual.length} events run`} past the leave dates — change ${manual.length === 1 ? 'it' : 'them'} first.`
        : `${eventsInTheWay.length === 1 ? 'A working-day event is' : 'Working-day events are'} on these dates — tick "Remove" or pick other dates.`
      : verdict.kind === 'on-leave'
        ? repeats
          ? 'Every date falls on leave.'
          : pickedOnLeave.classIds.length + pickedOnLeave.departmentIds.length > 0
            ? 'Some classes ticked are on leave.'
            : 'Some classes are on leave — tick the classes this is for.'
        : null;

  /*
   * While the dates sit on leave, only the types that ARE leave are offered —
   * plus whatever an existing leave entry already is, so editing a sports day
   * that closes the school does not open on a blank type.
   */
  const typeOptions = EVENT_TYPES.filter(
    (meta) => !lockedToLeave || meta.closes || meta.value === values.holiday_type,
  ).map((meta) => ({ value: meta.value, label: meta.label }));

  const startDate = start ? parseISO(start) : null;
  const validStart = startDate && isValid(startDate) ? startDate : null;

  /**
   * The month beside the fields: the range shaded, and a dot for what is
   * already there — red for whole-school leave, amber for some classes' leave,
   * blue for a working-day event. A day in the range that the rule refuses
   * for the classes chosen is drawn in red.
   */
  function dayMarker(day: Date): DayMarker | null {
    const iso = format(day, ISO);
    const leaveName = leaveByDay.get(iso);
    const here = entriesByDay.get(iso) ?? [];
    const partLeave = here.find((span) => span.leave && !isWholeSchool(span));
    const event = here.find((span) => !span.leave);
    const inRange = Boolean(start) && iso > start && iso <= end;
    const isEnd = inRange && iso === end;
    const picked = Boolean(start) && iso >= start && iso <= end;
    const clash =
      picked &&
      here.some((span) => span.leave !== isLeave && audiencesMeet(span, audience));

    const dot = leaveName
      ? 'bg-destructive'
      : partLeave
        ? 'bg-warning'
        : event
          ? 'bg-primary'
          : undefined;
    if (!dot && !inRange && !clash) return null;
    return {
      dot,
      label: leaveName
        ? `Leave — ${leaveName}`
        : partLeave
          ? `Leave for some classes — ${partLeave.name}`
          : event
            ? `Event — ${event.name}`
            : undefined,
      className: cn(
        inRange && !isEnd && 'bg-primary/15 text-foreground hover:bg-primary/25',
        isEnd &&
          'bg-primary font-semibold text-primary-foreground hover:bg-primary-hover hover:text-primary-foreground',
        clash && 'bg-destructive-subtle font-semibold text-destructive ring-1 ring-destructive/50',
      ),
    };
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/*
        `sm:` is load-bearing: DialogContent's own base class sets
        `sm:max-w-lg`, and a bare `max-w-4xl` loses to it at every width the
        dialog is actually read at.
      */}
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader icon={isLeave ? Palmtree : CalendarDays}>
          <DialogTitle>{series ? 'Edit calendar event' : 'Add to the calendar'}</DialogTitle>
          <DialogDescription>
            {series && series.recurrence !== 'none'
              ? 'Saving rewrites every date of this repeating event.'
              : 'Leave, exams, sports, meetings — anything the school year contains.'}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(submit)} className="space-y-5" noValidate>
            <DialogSection
              title="Leave or working day"
              description="Leave and a working-day event cannot share a day for the same classes. Both can be for the whole school or for some classes."
            >
              <div role="radiogroup" aria-label="Leave or working day" className="grid gap-3 sm:grid-cols-2">
                <KindCard
                  kind="leave"
                  selected={isLeave}
                  icon={Palmtree}
                  title="Leave"
                  detail="School closed — for everyone, or only the classes you tick below. Attendance is not taken for those on leave."
                  onSelect={() => chooseKind('leave')}
                />
                <KindCard
                  kind="working"
                  selected={!isLeave}
                  icon={School}
                  title="Working day"
                  detail={
                    lockedToLeave
                      ? 'Not allowed on a leave day. Pick other dates to add a working-day event.'
                      : 'School open — an exam, sports day, meeting. Classes on leave those days cannot be picked.'
                  }
                  locked={lockedToLeave}
                  onSelect={() => chooseKind('working')}
                />
              </div>

              {lock && (
                <div
                  role="status"
                  className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning-subtle/60 p-3 text-sm"
                >
                  <Lock className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                  <p className="min-w-0">
                    <span className="font-semibold">
                      {formatDate(lock.date, 'EEE, dd MMM yyyy')} is already a leave day
                    </span>{' '}
                    ({lock.span.name}). Only leave can be added on a leave day, so this entry is set to
                    Leave. To add a working-day event, pick dates that are not leave.
                  </p>
                </div>
              )}
            </DialogSection>

            <DialogSection title="Details">
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  control={form.control}
                  name="name"
                  label="Event name"
                  placeholder={isLeave ? 'Diwali holidays' : 'Annual Sports Day'}
                  required
                  className="sm:col-span-2"
                />

                <SelectField
                  control={form.control}
                  name="holiday_type"
                  label="Type"
                  required
                  options={typeOptions}
                  description={typeMeta?.description}
                  onValueChange={onTypeChange}
                />

                <ColourPicker
                  value={values.color ?? '#64748b'}
                  onChange={(color) => form.setValue('color', color, { shouldDirty: true })}
                  error={form.formState.errors.color?.message}
                />
              </div>
            </DialogSection>

            <DialogSection
              title="Dates"
              aside={
                <div
                  role="tablist"
                  aria-label="One day or a date range"
                  className="inline-flex rounded-lg border bg-muted/50 p-0.5"
                >
                  <ModeButton active={mode === 'single'} onClick={() => switchMode('single')}>
                    <CalendarDays className="size-3.5" aria-hidden />
                    One day
                  </ModeButton>
                  <ModeButton active={mode === 'range'} onClick={() => switchMode('range')}>
                    <CalendarRange className="size-3.5" aria-hidden />
                    Date range
                  </ModeButton>
                </div>
              }
            >
              <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_auto]">
                <div className="min-w-0 space-y-4">
                  {mode === 'single' ? (
                    <DateField
                      control={form.control}
                      name="start_date"
                      label="Date"
                      required
                      clearable={false}
                    />
                  ) : (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <DateField
                          control={form.control}
                          name="start_date"
                          label="From"
                          required
                          clearable={false}
                        />
                        <DateField
                          control={form.control}
                          name="end_date"
                          label="To"
                          required
                          clearable={false}
                          min={start || null}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-muted-foreground">Quick length</p>
                        <div className="flex flex-wrap gap-1.5">
                          {QUICK_SPANS.map((option) => {
                            const active =
                              Boolean(start) &&
                              differenceInCalendarDays(parseISO(end), parseISO(start)) + 1 ===
                                option.days;
                            return (
                              <Button
                                key={option.days}
                                type="button"
                                size="sm"
                                variant={active ? 'default' : 'outline'}
                                className="h-7 rounded-full px-3 text-xs"
                                disabled={!start}
                                onClick={() => quickSpan(option.days)}
                              >
                                {option.label}
                              </Button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}

                  <RangeSummary start={start} end={end} isLeave={isLeave} />
                </div>

                <div className="self-start rounded-xl border bg-muted/30 p-3">
                  <Calendar
                    // Re-seeded on the first day's month, so a date typed into
                    // the field above brings the month with it.
                    key={`${open}-${start.slice(0, 7)}`}
                    selected={validStart}
                    onSelect={pickDay}
                    dayMarker={dayMarker}
                  />
                  <div className="mt-2 space-y-1 border-t pt-2 text-xs text-muted-foreground">
                    <p>
                      {mode === 'single'
                        ? 'Click a day to pick it.'
                        : pickingEnd
                          ? 'Now click the last day.'
                          : 'Click the first day, then the last.'}
                    </p>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      <LegendDot className="bg-destructive">Leave</LegendDot>
                      <LegendDot className="bg-warning">Some classes&apos; leave</LegendDot>
                      <LegendDot className="bg-primary">Event</LegendDot>
                    </div>
                  </div>
                </div>
              </div>

              {eventsInTheWay.length > 0 && (
                <EventsInTheWay
                  removals={removals}
                  wholeSchool={isWholeSchool(audience)}
                  names={names}
                  agreed={removeAgreed}
                  onAgree={(agree) => setRemoveKey(agree ? clashKey : null)}
                />
              )}
            </DialogSection>

            <DialogSection
              title="Repeats"
              aside={
                repeats ? (
                  <Badge variant="outline" className="gap-1 font-normal">
                    <Repeat className="size-3" aria-hidden />
                    {dates} {dates === 1 ? 'date' : 'dates'}
                  </Badge>
                ) : undefined
              }
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  control={form.control}
                  name="recurrence"
                  label="How often"
                  options={RECURRENCE_OPTIONS.map((option) => ({
                    value: option.value,
                    label: option.label,
                  }))}
                />
                {repeats && (
                  <DateField
                    control={form.control}
                    name="recurrence_until"
                    label="Repeat until"
                    required
                    min={start || null}
                  />
                )}
              </div>

              {repeats && occurrences.length > MAX_OCCURRENCES && (
                <p className="text-sm text-destructive">
                  That is {occurrences.length} dates — more than the {MAX_OCCURRENCES} one event may
                  hold. Bring the end date closer.
                </p>
              )}

              {repeats && !isLeave && skipped.length > 0 && (
                <p className="flex items-start gap-2 rounded-lg bg-warning-subtle/60 p-2.5 text-sm">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                  <span className="min-w-0">
                    {skippedSummary(skipped)}
                    {isWholeSchool(audience) &&
                      skipped.some((entry) => !isWholeSchool(entry.clash.span)) &&
                      ' Some of that leave is for a few classes only: tick the classes this is for to keep those dates for the rest.'}
                  </span>
                </p>
              )}

              {repeats && verdict.kind === 'on-leave' && (
                <p className="text-sm text-destructive">
                  Every date of this repeat falls on leave for these classes, so there is nothing to
                  add.
                </p>
              )}
            </DialogSection>

            <AudiencePicker
              lookups={lookups}
              names={names}
              isLeave={isLeave}
              classIds={classIds}
              departmentIds={departmentIds}
              onToggle={toggleAudience}
              onLeave={onLeave}
              pickedOnLeave={pickedOnLeave}
              someOnLeave={someOnLeave}
              onDropOnLeave={dropOnLeave}
              onTickOthers={tickEveryoneNotOnLeave}
              busy={busy}
            />

            <TextAreaField
              control={form.control}
              name="description"
              label="Notes"
              placeholder="Anything families or staff should know."
            />

            <DialogFooter className="sm:items-center">
              {blockReason ? (
                <p
                  role="status"
                  className="mr-auto flex min-w-0 items-center gap-1.5 text-sm font-medium text-destructive"
                >
                  <Ban className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 truncate">{blockReason}</span>
                </p>
              ) : (
                <p className="mr-auto hidden min-w-0 truncate text-sm text-muted-foreground sm:block">
                  <FooterSummary
                    isLeave={isLeave}
                    dates={dates}
                    audienceCount={audienceCount}
                    start={start}
                    end={end}
                  />
                </p>
              )}
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={pending || occurrences.length > MAX_OCCURRENCES || blockReason !== null}
              >
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {series ? 'Save changes' : isLeave ? 'Add leave' : 'Add event'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function KindCard({
  kind,
  selected,
  icon: Icon,
  title,
  detail,
  locked = false,
  onSelect,
}: {
  kind: DayKind;
  selected: boolean;
  icon: typeof Palmtree;
  title: string;
  detail: string;
  locked?: boolean;
  onSelect: () => void;
}) {
  const leave = kind === 'leave';
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={locked || undefined}
      onClick={onSelect}
      className={cn(
        'group relative flex items-start gap-3 rounded-xl border p-3.5 text-left transition',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected
          ? leave
            ? 'border-destructive/50 bg-destructive-subtle/50 ring-1 ring-destructive/30'
            : 'border-primary/50 bg-primary-subtle/60 ring-1 ring-primary/30'
          : 'hover:border-foreground/20 hover:bg-muted/40',
        locked && 'cursor-not-allowed opacity-60 hover:border-border hover:bg-transparent',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'grid size-10 shrink-0 place-items-center rounded-lg',
          leave ? 'bg-destructive-subtle text-destructive' : 'bg-primary-subtle text-primary-strong',
        )}
      >
        {locked ? <Lock className="size-5" /> : <Icon className="size-5" />}
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block font-semibold">{title}</span>
        <span className="block text-xs leading-relaxed text-muted-foreground">{detail}</span>
      </span>
      <span
        aria-hidden
        className={cn(
          'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border transition',
          selected
            ? leave
              ? 'border-destructive bg-destructive text-destructive-foreground'
              : 'border-primary bg-primary text-primary-foreground'
            : 'border-muted-foreground/40',
        )}
      >
        {selected && <Check className="size-3" />}
      </span>
    </button>
  );
}

function ModeButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

/** "Mon, 20 Oct → Fri, 24 Oct 2026 · 5 days", in a strip that says what kind of day it is. */
function RangeSummary({ start, end, isLeave }: { start: string; end: string; isLeave: boolean }) {
  if (!start) {
    return (
      <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
        Pick a date, or click one on the month.
      </p>
    );
  }

  const days = end >= start ? differenceInCalendarDays(parseISO(end), parseISO(start)) + 1 : 1;
  const sameYear = start.slice(0, 4) === end.slice(0, 4);

  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-xl border p-3',
        isLeave ? 'border-destructive/30 bg-destructive-subtle/40' : 'border-primary/30 bg-primary-subtle/40',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'grid size-11 shrink-0 place-items-center rounded-lg text-center leading-none',
          isLeave ? 'bg-destructive text-destructive-foreground' : 'bg-primary text-primary-foreground',
        )}
      >
        <span>
          <span className="block text-base font-bold tabular-nums">{days}</span>
          <span className="block text-[0.625rem] font-medium uppercase">
            {days === 1 ? 'day' : 'days'}
          </span>
        </span>
      </span>
      <div className="min-w-0 text-sm">
        <p className="font-semibold tabular-nums">
          {days === 1
            ? formatDate(start, 'EEE, dd MMM yyyy')
            : `${formatDate(start, sameYear ? 'EEE, dd MMM' : 'EEE, dd MMM yyyy')} → ${formatDate(end, 'EEE, dd MMM yyyy')}`}
        </p>
        <p className="text-xs text-muted-foreground">
          {isLeave ? 'Leave — the school is closed on these days.' : 'Working day — the school is open.'}
        </p>
      </div>
    </div>
  );
}

function FooterSummary({
  isLeave,
  dates,
  audienceCount,
  start,
  end,
}: {
  isLeave: boolean;
  dates: number;
  audienceCount: number;
  start: string;
  end: string;
}) {
  if (!start) return null;
  const days = end >= start ? differenceInCalendarDays(parseISO(end), parseISO(start)) + 1 : 1;
  const parts = [
    isLeave ? 'Leave' : 'Working day',
    days === 1 ? '1 day' : `${days} days`,
    dates > 1 ? `repeats on ${dates} dates` : null,
    audienceCount === 0 ? 'whole school' : `${audienceCount} selected`,
  ].filter(Boolean);
  return <>{parts.join(' · ')}</>;
}

/**
 * The colour, as twelve swatches and an escape hatch.
 *
 * A bare `<input type="color">` is the smaller component and produces a
 * calendar in twelve shades of nearly-white, because the OS picker opens on
 * whatever was used last and there is nothing steering the choice. The swatches
 * are the Tailwind 500s — they hold up against both themes — and the text input
 * is still there for a school with a house colour to match.
 */
function ColourPicker({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  return (
    <div className="space-y-2">
      <FormLabel>Colour</FormLabel>
      <div className="flex flex-wrap items-center gap-1.5">
        {COLOR_SWATCHES.map((swatch) => {
          const active = swatch.value.toLowerCase() === value.toLowerCase();
          return (
            <button
              key={swatch.value}
              type="button"
              title={swatch.name}
              aria-label={swatch.name}
              aria-pressed={active}
              onClick={() => onChange(swatch.value)}
              className={cn(
                'flex size-6 items-center justify-center rounded-full ring-offset-background transition hover:scale-110',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                active && 'ring-2 ring-foreground ring-offset-2',
              )}
              style={{ backgroundColor: swatch.value }}
            >
              {active && <Check className="size-3.5 text-white drop-shadow" aria-hidden />}
            </button>
          );
        })}
        <Input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-7 w-24 font-mono text-xs"
          aria-label="Colour hex code"
        />
      </div>
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : (
        <FormDescription>The dot beside this event everywhere it appears.</FormDescription>
      )}
    </div>
  );
}

/** Nothing ticked means the whole school — said in words, not left to inference. */
function AudiencePicker({
  lookups,
  names,
  isLeave,
  classIds,
  departmentIds,
  onToggle,
  onLeave,
  pickedOnLeave,
  someOnLeave,
  onDropOnLeave,
  onTickOthers,
  busy,
}: {
  lookups: CalendarLookups;
  names: NameBook;
  isLeave: boolean;
  classIds: string[];
  departmentIds: string[];
  onToggle: (field: 'class_ids' | 'department_ids', id: string) => void;
  /** A working-day event: who is on leave on its dates. Not listed. */
  onLeave: { classes: Map<string, Clash>; departments: Map<string, Clash> };
  /** …and which of them are ticked anyway (an older event, or dates moved onto their leave). */
  pickedOnLeave: { classIds: string[]; departmentIds: string[] };
  someOnLeave: boolean;
  onDropOnLeave: () => void;
  onTickOthers: () => void;
  /** Leave: who already has a working-day event on its dates — named beside them. */
  busy: { classes: Map<string, Clash>; departments: Map<string, Clash> };
}) {
  const total = classIds.length + departmentIds.length;
  const pickedCount = pickedOnLeave.classIds.length + pickedOnLeave.departmentIds.length;
  const offList = {
    classIds: [...onLeave.classes.keys()],
    departmentIds: [...onLeave.departments.keys()],
  };
  const firstLeave = [...onLeave.classes.values(), ...onLeave.departments.values()][0];

  const reasons = (clashes: Map<string, Clash>) =>
    new Map([...clashes].map(([id, clash]) => [id, clash.span.name]));

  return (
    <DialogSection
      title={isLeave ? 'Who is on leave' : "Who it's for"}
      description={
        isLeave
          ? 'Tick nothing to close the whole school, or tick only the classes that are off. Only their families are told, and their attendance register stays shut those days.'
          : 'Tick nothing to publish this to everybody. A class shows it to that class and its families; a department shows it to its staff. Classes on leave on these dates are not listed.'
      }
      aside={
        <Badge variant={total === 0 ? 'secondary' : 'outline'} className="gap-1">
          <Users className="size-3" aria-hidden />
          {total === 0 ? 'Whole school' : `${total} selected`}
        </Badge>
      }
    >
      {pickedCount > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 bg-destructive-subtle/50 p-3 text-sm"
        >
          <Ban className="size-4 shrink-0 text-destructive" aria-hidden />
          <p className="min-w-0 flex-1">
            <span className="font-semibold">{describeWho(pickedOnLeave, names).text}</span>{' '}
            {pickedCount === 1 ? 'is' : 'are'} on leave on these dates, so{' '}
            {pickedCount === 1 ? 'it' : 'they'} cannot be part of this event.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={onDropOnLeave}>
            <X className="size-3.5" aria-hidden />
            Take {pickedCount === 1 ? 'it' : 'them'} off
          </Button>
        </div>
      )}

      {!isLeave && total === 0 && someOnLeave && firstLeave && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/40 bg-warning-subtle/60 p-3 text-sm"
        >
          <TriangleAlert className="size-4 shrink-0 text-warning-strong" aria-hidden />
          <p className="min-w-0 flex-1">
            <span className="font-semibold">{describeWho(offList, names).text}</span>{' '}
            {offList.classIds.length + offList.departmentIds.length === 1 ? 'is' : 'are'} on leave on{' '}
            {formatDate(firstLeave.date, 'dd MMM')} ({firstLeave.span.name}), so this cannot be for
            the whole school. Tick the classes it is for.
          </p>
          {lookups.classes.length > onLeave.classes.size && (
            <Button type="button" size="sm" variant="outline" onClick={onTickOthers}>
              <CheckCheck className="size-3.5" aria-hidden />
              Tick every class not on leave
            </Button>
          )}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <TickList
          title="Classes"
          empty="This year has no classes yet."
          options={lookups.classes}
          selected={classIds}
          onToggle={(id) => onToggle('class_ids', id)}
          hidden={isLeave ? undefined : onLeave.classes}
          busy={isLeave ? reasons(busy.classes) : undefined}
        />
        <TickList
          title="Departments"
          empty="No departments are set up."
          options={lookups.departments}
          selected={departmentIds}
          onToggle={(id) => onToggle('department_ids', id)}
          hidden={isLeave ? undefined : onLeave.departments}
          busy={isLeave ? reasons(busy.departments) : undefined}
        />
      </div>

      {!isLeave && someOnLeave && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <EyeOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0">
            Not listed, because they are on leave on these dates:{' '}
            {[
              ...[...onLeave.classes].map(([id, clash]) => ({
                id,
                name: names.classes.get(id),
                leave: clash.span.name,
              })),
              ...[...onLeave.departments].map(([id, clash]) => ({
                id,
                name: names.departments.get(id),
                leave: clash.span.name,
              })),
            ]
              .filter((row) => row.name)
              .map((row) => `${row.name} (${row.leave})`)
              .join(', ')}
            .
          </span>
        </p>
      )}
    </DialogSection>
  );
}

function TickList({
  title,
  empty,
  options,
  selected,
  onToggle,
  hidden,
  busy,
}: {
  title: string;
  empty: string;
  options: { id: string; name: string }[];
  selected: string[];
  onToggle: (id: string) => void;
  /** Not offered at all: on leave, for a working-day event. */
  hidden?: ReadonlyMap<string, unknown>;
  /** Offered with a warning beside it: has an event on these dates, for leave. */
  busy?: ReadonlyMap<string, string>;
}) {
  // The tick and its name are siblings paired by id, never a <label> around
  // the Checkbox: Radix renders that as a <button>, so the label forwarded
  // each activation back into the control it wrapped and the two bounced until
  // the tab stopped answering. See `Tickable` in components/shared/board-atoms.
  // Both lists on this dialog mount at once, so the ids carry a per-list
  // prefix rather than the option id alone.
  const listId = useId();
  const shown = hidden ? options.filter((option) => !hidden.has(option.id)) : options;

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      {options.length === 0 ? (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">{empty}</p>
      ) : shown.length === 0 ? (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          Every one of them is on leave on these dates.
        </p>
      ) : (
        <ScrollArea className="h-40 rounded-md border">
          <div className="space-y-1 p-2">
            {shown.map((option) => {
              const checked = selected.includes(option.id);
              const reason = busy?.get(option.id);
              return (
                <div
                  key={option.id}
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted"
                >
                  <Checkbox
                    id={`${listId}-${option.id}`}
                    checked={checked}
                    onCheckedChange={() => onToggle(option.id)}
                  />
                  <label
                    htmlFor={`${listId}-${option.id}`}
                    className="min-w-0 flex-1 cursor-pointer truncate"
                  >
                    {option.name}
                  </label>
                  {reason && (
                    <span
                      title={`Has a working-day event on these dates: ${reason}`}
                      className={cn(
                        'max-w-[50%] shrink-0 truncate rounded-full px-1.5 py-px text-[0.6875rem] font-medium',
                        checked
                          ? 'bg-destructive-subtle text-destructive'
                          : 'bg-warning-subtle text-warning-strong',
                      )}
                    >
                      {reason}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}

/**
 * The working-day events leave would sit on top of: named, dated, who they are
 * for, and what "remove them" would do to each — so the box is ticked knowing
 * exactly what goes.
 */
function EventsInTheWay({
  removals,
  wholeSchool,
  names,
  agreed,
  onAgree,
}: {
  removals: readonly Removal[];
  wholeSchool: boolean;
  names: NameBook;
  agreed: boolean;
  onAgree: (agree: boolean) => void;
}) {
  const checkboxId = useId();
  const one = removals.length === 1;
  const removable = removals.filter((removal) => removal.kind !== 'manual');
  const manual = removals.length - removable.length;
  const shown = removals.slice(0, 8);

  return (
    <div
      role="alert"
      className={cn(
        'space-y-3 rounded-xl border p-3 text-sm',
        agreed ? 'border-warning/50 bg-warning-subtle/50' : 'border-destructive/40 bg-destructive-subtle/50',
      )}
    >
      <p
        className={cn(
          'flex items-center gap-2 font-semibold',
          agreed ? 'text-warning-strong' : 'text-destructive',
        )}
      >
        {agreed ? (
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
        ) : (
          <Ban className="size-4 shrink-0" aria-hidden />
        )}
        {agreed
          ? `Saving will clear ${removable.length === 1 ? 'this event' : `these ${removable.length} events`} from the leave dates`
          : `Leave cannot be added over ${one ? 'a working-day event' : 'working-day events'}`}
      </p>

      <ul className="divide-y divide-border/60 overflow-hidden rounded-none border bg-card/70">
        {shown.map((removal) => (
          <li
            key={`${removal.clash.span.id ?? removal.clash.span.name}-${removal.clash.span.start_date}`}
            className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2"
          >
            <span className="font-medium">{removal.clash.span.name}</span>
            <span className="tabular-nums text-muted-foreground">
              {formatDate(removal.clash.date, 'EEE, dd MMM')}
            </span>
            <span className="text-xs text-muted-foreground">
              ·{' '}
              {isWholeSchool(removal.clash.span)
                ? 'Whole school'
                : describeWho(removal.clash.span, names).text}
            </span>
            <span
              className={cn(
                'ml-auto rounded-full px-2 py-0.5 text-[0.6875rem] font-medium',
                removal.kind === 'manual'
                  ? 'bg-destructive-subtle text-destructive'
                  : removal.kind === 'delete'
                    ? 'bg-muted text-muted-foreground'
                    : 'bg-primary-subtle text-primary-subtle-foreground',
              )}
            >
              {removalLabel(removal, names)}
            </span>
          </li>
        ))}
        {removals.length > shown.length && (
          <li className="px-3 py-2 text-muted-foreground">
            and {removals.length - shown.length} more
          </li>
        )}
      </ul>

      {removable.length > 0 && (
        <div className="flex items-start gap-2.5">
          <Checkbox
            id={checkboxId}
            checked={agreed}
            disabled={manual > 0}
            onCheckedChange={(checked) => onAgree(checked === true)}
            className="mt-0.5"
          />
          <label htmlFor={checkboxId} className={cn('min-w-0', manual > 0 ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
            <span className="block font-medium">
              Remove {removable.length === 1 ? 'it' : `these ${removable.length}`} from the leave dates
            </span>
            <span className="block text-xs text-muted-foreground">
              Only the dates under the leave change. An event shared with other classes stays for
              them; the rest of a repeating event is kept.
            </span>
          </label>
        </div>
      )}

      {(manual > 0 || removable.length === 0) && (
        <p className="text-muted-foreground">
          {manual === 1 ? 'One event runs' : `${manual} events run`} past the leave dates, so{' '}
          {manual === 1 ? 'it is' : 'they are'} not cleared for you: change{' '}
          {manual === 1 ? 'it' : 'them'} on the calendar first, or pick other dates
          {wholeSchool ? '' : ' or classes'}.
        </p>
      )}
    </div>
  );
}

function LegendDot({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn('size-1.5 rounded-full', className)} aria-hidden />
      {children}
    </span>
  );
}
