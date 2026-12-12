'use server';

import { revalidatePath, updateTag } from 'next/cache';

import {
  failed,
  guardedAction,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { getSession, requirePage } from '@/lib/auth/session';
import { recordAudit } from '@/lib/audit';
import { createClient } from '@/lib/supabase/server';
import { formatDate } from '@/lib/format';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import { calendarCacheTag } from '@/features/calendar/portal-cache';
import { MAX_OCCURRENCES } from '@/features/calendar/constants';
import {
  describeWho,
  isWholeSchool,
  judgeEntry,
  listEvents,
  planRemovals,
  refusalOf,
  type Audience,
  type CalendarSpan,
  type Clash,
  type NameBook,
  type Removal,
} from '@/features/calendar/leave-days';
import { expandRecurrence, type Occurrence } from '@/features/calendar/recurrence';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import {
  calendarEventSchema,
  calendarImportSchema,
  type CalendarEventValues,
} from '@/features/calendar/schema';

/**
 * Writes for the school calendar.
 *
 * ── Why these are hand-written and not `createCrudActions` ──────────────────
 * Every one of them touches three tables. A repeating event is N rows in
 * `holidays`, each of which needs its own copies of the audience rows, and an
 * edit has to throw away the old dates before it writes the new ones —
 * otherwise moving a weekly assembly from Monday to Tuesday leaves the Mondays
 * behind and the school has two assemblies a week. The factory writes one row
 * and reports a unique violation, which is not this shape.
 */

const CALENDAR_PATHS = [
  '/academics/calendar',
  '/settings/calendar',
  '/parent/calendar',
  '/my/calendar',
];

/**
 * Every screen that shows a calendar, and the school's cached copy of it.
 *
 * ── Why the tag as well as the paths ──────────────────────────────────────
 * `revalidatePath` clears Next's render cache for a route on THIS deployment.
 * It does not touch the Data Cache entry that `portal-cache.ts` fills, which is
 * keyed on the school and shared across every instance — so without the tag, a
 * school publishing a closure would see its own page update and every family's
 * stay two minutes stale. Two minutes is the TTL, so it would eventually
 * correct itself, which is exactly the kind of bug that gets reported as
 * "sometimes the calendar is wrong" and never reproduced.
 *
 * ── `updateTag` and not `revalidateTag` ───────────────────────────────────
 * Next 16 split them, and the difference is exactly what this call needs.
 * `revalidateTag(tag, profile)` marks the entry stale and keeps SERVING the
 * stale copy while it refreshes — so the administrator who just published a
 * closure would reload their own page and see the old calendar. `updateTag`
 * expires it, and the next request waits for fresh data: read-your-own-writes,
 * which the reference says is what it is for. It may only be called from a
 * Server Action, which every caller here is.
 *
 * (The single-argument `revalidateTag(tag)` is deprecated in 16 and would have
 * type-errored. Worth knowing before reaching for it elsewhere.)
 *
 * SCALE-PLAN SESSION Q calls this "explicit invalidation on write", and it is
 * the reason G30 refuses a cached function with no tag.
 */
const refresh = async () => {
  for (const path of CALENDAR_PATHS) revalidatePath(path);

  /**
   * The school comes from the session rather than from a parameter.
   *
   * Every call site here sits outside its own `guardedAction` callback, so the
   * session the action verified is out of scope by the time this runs — and
   * threading a school id through four call sites is four chances to pass the
   * wrong one. `getSession()` is `cache()`d, so this is free: whichever of it
   * and the action's own `requirePage` ran first has already paid.
   *
   * A write that somehow reached here with no session invalidates the paths and
   * not the tag, which is the safe half to lose: the entry expires on its own
   * within the TTL.
   */
  const session = await getSession();
  if (session) updateTag(calendarCacheTag(session.schoolId));
};

/** The columns of one `holidays` row, without the parts that vary per date. */
function eventColumns(values: CalendarEventValues, schoolId: string) {
  return {
    school_id: schoolId,
    name: values.name,
    holiday_type: values.holiday_type,
    color: values.color,
    closes_school: values.closes_school,
    academic_session_id: values.academic_session_id,
    description: values.description,
  };
}

/**
 * Attach the audience to a set of rows.
 *
 * Copied onto every occurrence rather than left on the parent — see 0322. An
 * empty audience writes nothing, which is exactly how "the whole school" is
 * spelled, and the trigger sets `is_school_wide` back to true on its own.
 */
async function writeScope(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  holidayIds: string[],
  classIds: string[],
  departmentIds: string[],
): Promise<void> {
  if (holidayIds.length === 0) return;

  if (classIds.length > 0) {
    const rows = holidayIds.flatMap((holidayId) =>
      classIds.map((classId) => ({ school_id: schoolId, holiday_id: holidayId, class_id: classId })),
    );
    const { error } = await supabase.from('holiday_classes').insert(rows);
    if (error) throw error;
  }

  if (departmentIds.length > 0) {
    const rows = holidayIds.flatMap((holidayId) =>
      departmentIds.map((departmentId) => ({
        school_id: schoolId,
        holiday_id: holidayId,
        department_id: departmentId,
      })),
    );
    const { error } = await supabase.from('holiday_departments').insert(rows);
    if (error) throw error;
  }
}

/**
 * The entries of the OTHER kind between two dates, with who each is for.
 *
 * Leave is checked against working-day events and a working-day event against
 * leave (see `leave-days.ts`), so only that half of the calendar is read. The
 * series being edited is left out, or an entry could never be moved by a day:
 * its old dates would clash with its new ones.
 *
 * Paged: a yearly closure repeated to 2030 spans years of weekly assemblies,
 * and PostgREST would otherwise hand back the first thousand rows and say
 * nothing about the rest.
 */
async function spansBetween(
  supabase: Awaited<ReturnType<typeof createClient>>,
  leave: boolean,
  from: string,
  to: string,
  excludeSeriesId: string | null,
): Promise<CalendarSpan[]> {
  const rows = await selectAll<{
    id: string;
    name: string;
    start_date: string;
    end_date: string;
    recurrence_parent_id: string | null;
    holiday_classes: { class_id: string }[] | null;
    holiday_departments: { department_id: string }[] | null;
  }>(
    () =>
      supabase
        .from('holidays')
        .select(
          'id, name, start_date, end_date, recurrence_parent_id, holiday_classes(class_id), holiday_departments(department_id)',
        )
        .eq('closes_school', leave)
        .lte('start_date', to)
        .gte('end_date', from) as never,
    { label: 'holidays/calendar-rule' },
  );

  return rows
    .filter(
      (row) =>
        !excludeSeriesId ||
        (row.id !== excludeSeriesId && row.recurrence_parent_id !== excludeSeriesId),
    )
    .map((row) => ({
      name: row.name,
      start_date: row.start_date,
      end_date: row.end_date,
      leave,
      classIds: (row.holiday_classes ?? []).map((join) => join.class_id),
      departmentIds: (row.holiday_departments ?? []).map((join) => join.department_id),
      seriesId: row.recurrence_parent_id ?? row.id,
      id: row.id,
    }));
}

/** The names a refusal may need, and only those. */
async function namesFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  audiences: Audience[],
): Promise<NameBook> {
  const classIds = [...new Set(audiences.flatMap((audience) => audience.classIds))];
  const departmentIds = [...new Set(audiences.flatMap((audience) => audience.departmentIds))];
  const [{ data: classes }, { data: departments }] = await Promise.all([
    classIds.length > 0
      ? supabase.from('classes').select('id, name').in('id', classIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    departmentIds.length > 0
      ? supabase.from('departments').select('id, name').in('id', departmentIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  return {
    classes: new Map((classes ?? []).map((row) => [row.id, row.name])),
    departments: new Map((departments ?? []).map((row) => [row.id, row.name])),
  };
}

/**
 * The dates the form describes, once the leave rule has had its say.
 *
 * Leave over a working-day event for the same people is refused, every event
 * named — unless the person ticked "remove these" for exactly the events that
 * are there now, in which case the plan carries the removals and the caller
 * makes them once the leave is written. A working-day event on its classes'
 * leave is refused when it is a one-off, and keeps every date but those when
 * it repeats (see `leave-days.ts`). Leave over leave, and two events on a day,
 * are fine.
 */
async function planOccurrences(
  supabase: Awaited<ReturnType<typeof createClient>>,
  values: CalendarEventValues,
  excludeSeriesId: string | null,
): Promise<{ occurrences: Occurrence[]; skipped: Clash[]; removals: Removal[] }> {
  const occurrences = expandRecurrence(
    values.start_date,
    values.end_date,
    values.recurrence,
    values.recurrence_until,
  );

  if (occurrences.length > MAX_OCCURRENCES) {
    throw new Error(
      `That repeats ${occurrences.length} times. Bring the "repeat until" date closer — ${MAX_OCCURRENCES} is the most one event may hold.`,
    );
  }

  const entry = {
    leave: values.closes_school,
    repeats: values.recurrence !== 'none',
    classIds: values.class_ids,
    departmentIds: values.department_ids,
  };

  const spans = await spansBetween(
    supabase,
    !values.closes_school,
    occurrences[0].start_date,
    occurrences[occurrences.length - 1].end_date,
    excludeSeriesId,
  );
  const verdict = judgeEntry(entry, occurrences, spans);

  if (verdict.kind === 'events-in-the-way' && values.remove_event_ids.length > 0) {
    const confirmed = new Set(values.remove_event_ids);
    const removals = planRemovals(entry, occurrences, verdict.clashes);
    const manual = removals.filter((removal) => removal.kind === 'manual');
    const unconfirmed = removals.filter(
      (removal) => removal.kind !== 'manual' && !confirmed.has(removal.clash.span.id ?? ''),
    );

    if (manual.length > 0) {
      const one = manual.length === 1;
      throw new Error(
        `${listEvents(manual.map((removal) => removal.clash))} ${one ? 'runs' : 'run'} past the leave dates, so ${one ? 'it is' : 'they are'} not removed for you. Change ${one ? 'it' : 'them'} first, or pick other dates.`,
      );
    }
    if (unconfirmed.length > 0) {
      throw new Error(
        `More is on these dates than you agreed to remove: ${listEvents(unconfirmed.map((removal) => removal.clash))}. Open the leave again to see the full list.`,
      );
    }
    return { occurrences, skipped: [], removals };
  }

  if (verdict.kind !== 'ok') {
    const names =
      verdict.kind === 'on-leave' ? await namesFor(supabase, [verdict.clash.span]) : undefined;
    throw new Error(refusalOf(verdict, entry, names) ?? 'Those dates are not free.');
  }

  return {
    occurrences: verdict.kept,
    skipped: verdict.skipped.map((entry) => entry.clash),
    removals: [],
  };
}

/**
 * Take one date out of whatever series it belongs to, so it can be changed on
 * its own.
 *
 * A later date simply loses its parent and becomes a one-off. The FIRST date
 * is the series' own row — deleting it would cascade the whole term away — so
 * its later dates move under the next one, which takes over the rule, and only
 * then is it free. The series keeps every other date; it just answers to a new
 * first row from here on.
 *
 * The order matters to `holidays_recurrence_parent_check` (0322): a row with a
 * parent may not carry a rule, so the new head gets the rule only after it has
 * lost its parent, and the old head gives its rule up last.
 */
async function detachOccurrence(
  supabase: Awaited<ReturnType<typeof createClient>>,
  row: { id: string; recurrence_parent_id: string | null; recurrence: string; recurrence_until: string | null },
): Promise<void> {
  if (row.recurrence_parent_id) {
    const { error } = await supabase
      .from('holidays')
      .update({ recurrence_parent_id: null })
      .eq('id', row.id);
    if (error) throw error;
    return;
  }

  const { data: children, error: childError } = await supabase
    .from('holidays')
    .select('id')
    .eq('recurrence_parent_id', row.id)
    .order('start_date');
  if (childError) throw childError;
  if (!children || children.length === 0) return;

  const [next, ...rest] = children;
  const steps = [
    supabase
      .from('holidays')
      .update({
        recurrence_parent_id: null,
        recurrence: row.recurrence as CalendarEventValues['recurrence'],
        recurrence_until: row.recurrence_until,
      })
      .eq('id', next.id),
    ...(rest.length > 0
      ? [
          supabase
            .from('holidays')
            .update({ recurrence_parent_id: next.id })
            .eq('recurrence_parent_id', row.id)
            .neq('id', next.id),
        ]
      : []),
    supabase.from('holidays').update({ recurrence: 'none', recurrence_until: null }).eq('id', row.id),
  ];
  // One at a time: each step leaves the table legal for the next.
  for (const step of steps) {
    const { error } = await step;
    if (error) throw error;
  }
}

/**
 * Clear the working-day events the person agreed to remove from the leave's
 * dates (see `planRemovals`). Runs after the leave is written: a failure here
 * leaves the leave saved and says which events still need clearing, rather
 * than losing events with no leave to show for it.
 *
 * Returns one line per event, for the audit entry and the toast.
 */
async function applyRemovals(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  removals: Removal[],
  leave: CalendarEventValues,
): Promise<string[]> {
  if (removals.length === 0) return [];

  const { data: rows, error } = await supabase
    .from('holidays')
    .select(
      'id, name, start_date, recurrence, recurrence_until, recurrence_parent_id, academic_session_id, holiday_classes(class_id), holiday_departments(department_id)',
    )
    .in(
      'id',
      removals.map((removal) => removal.clash.span.id ?? ''),
    )
    // The generated types carry no relation for the two audience tables.
    .returns<
      {
        id: string;
        name: string;
        start_date: string;
        recurrence: string;
        recurrence_until: string | null;
        recurrence_parent_id: string | null;
        academic_session_id: string | null;
        holiday_classes: { class_id: string }[] | null;
        holiday_departments: { department_id: string }[] | null;
      }[]
    >();
  if (error) throw error;
  const byId = new Map((rows ?? []).map((row) => [row.id, row]));

  const names = await namesFor(
    supabase,
    removals.flatMap((removal) => (removal.kind === 'narrow' ? [removal.drop] : [])),
  );
  const done: string[] = [];

  for (const removal of removals) {
    const row = byId.get(removal.clash.span.id ?? '');
    if (!row) continue; // Gone already — the person asked for it to be absent, and it is.
    const label = `${row.name} (${formatDate(row.start_date, 'dd MMM')})`;

    if (removal.kind === 'delete') {
      await detachOccurrence(supabase, row);
      const { error: deleteError } = await supabase.from('holidays').delete().eq('id', row.id);
      if (deleteError) throw deleteError;
      done.push(`${label} removed`);
      continue;
    }
    if (removal.kind !== 'narrow') continue;

    await detachOccurrence(supabase, row);
    const classIds = (row.holiday_classes ?? []).map((join) => join.class_id);
    const departmentIds = (row.holiday_departments ?? []).map((join) => join.department_id);
    const who = describeWho(removal.drop, names).text;

    if (isWholeSchool({ classIds, departmentIds })) {
      /*
       * "Everybody but Class 1" has no spelling except the list of everybody
       * else: every class of the event's year and every department, less the
       * ones on leave.
       */
      const sessionId = row.academic_session_id ?? leave.academic_session_id;
      const [{ data: classes }, { data: departments }] = await Promise.all([
        sessionId
          ? supabase.from('classes').select('id').eq('academic_session_id', sessionId)
          : Promise.resolve({ data: [] as { id: string }[] }),
        supabase.from('departments').select('id'),
      ]);
      const keepClasses = (classes ?? [])
        .map((entry) => entry.id)
        .filter((id) => !removal.drop.classIds.includes(id));
      const keepDepartments = (departments ?? [])
        .map((entry) => entry.id)
        .filter((id) => !removal.drop.departmentIds.includes(id));

      if (keepClasses.length + keepDepartments.length === 0) {
        const { error: deleteError } = await supabase.from('holidays').delete().eq('id', row.id);
        if (deleteError) throw deleteError;
        done.push(`${label} removed`);
        continue;
      }
      await writeScope(supabase, schoolId, [row.id], keepClasses, keepDepartments);
    } else {
      const remainingClasses = classIds.filter((id) => !removal.drop.classIds.includes(id));
      const remainingDepartments = departmentIds.filter(
        (id) => !removal.drop.departmentIds.includes(id),
      );
      if (remainingClasses.length + remainingDepartments.length === 0) {
        const { error: deleteError } = await supabase.from('holidays').delete().eq('id', row.id);
        if (deleteError) throw deleteError;
        done.push(`${label} removed`);
        continue;
      }
      if (removal.drop.classIds.length > 0) {
        const { error: classError } = await supabase
          .from('holiday_classes')
          .delete()
          .eq('holiday_id', row.id)
          .in('class_id', [...removal.drop.classIds]);
        if (classError) throw classError;
      }
      if (removal.drop.departmentIds.length > 0) {
        const { error: departmentError } = await supabase
          .from('holiday_departments')
          .delete()
          .eq('holiday_id', row.id)
          .in('department_id', [...removal.drop.departmentIds]);
        if (departmentError) throw departmentError;
      }
    }
    done.push(`${label}: ${who} taken off`);
  }

  return done;
}

/** Removals, with a failure turned into a sentence instead of an undone leave. */
async function clearForLeave(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  removals: Removal[],
  leave: CalendarEventValues,
): Promise<{ removed: string[]; removeFailed: string | null }> {
  try {
    return { removed: await applyRemovals(supabase, schoolId, removals, leave), removeFailed: null };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'an error';
    return {
      removed: [],
      removeFailed: `The leave is saved, but the events on its dates could not all be cleared (${reason}). Open those days on the calendar and remove them there.`,
    };
  }
}

/**
 * Who a closure is announced to.
 *
 * Nothing extra for whole-school leave: the alert's own audience is the school.
 * Leave for some classes names their children (and a department's, its staff),
 * so the families of Class 1 are told Class 1 is off and nobody else is told
 * the school is shut when it is not. Naming them is how `fireAlert` narrows:
 * once a caller names subjects, only the sides it named take part.
 */
async function closureRecipients(
  supabase: Awaited<ReturnType<typeof createClient>>,
  values: CalendarEventValues,
): Promise<{ studentIds?: string[]; staffIds?: string[] }> {
  if (values.class_ids.length === 0 && values.department_ids.length === 0) return {};

  const [students, staff] = await Promise.all([
    selectAllIn<{ id: string }>(
      values.class_ids,
      (chunk) =>
        supabase.from('students').select('id').eq('status', 'active').in('class_id', chunk),
      { label: 'students/closure-audience' },
    ),
    selectAllIn<{ id: string }>(
      values.department_ids,
      (chunk) =>
        supabase.from('staff').select('id').eq('status', 'active').in('department_id', chunk),
      { label: 'staff/closure-audience' },
    ),
  ]);

  return {
    studentIds: students.map((row) => row.id),
    staffIds: staff.map((row) => row.id),
  };
}

/**
 * Write a whole series: the parent, its later dates, and everyone's audience.
 *
 * The parent is inserted alone and first because the children reference it. If
 * the children fail the parent is deleted rather than left behind — a series
 * that is silently one date long is worse than a refusal, because nobody
 * notices until the second week does not happen.
 */
async function insertSeries(
  supabase: Awaited<ReturnType<typeof createClient>>,
  values: CalendarEventValues,
  schoolId: string,
): Promise<{
  id: string;
  dates: number;
  skipped: number;
  removed: string[];
  removeFailed: string | null;
}> {
  const { occurrences, skipped, removals } = await planOccurrences(supabase, values, null);

  const base = eventColumns(values, schoolId);
  const [first, ...rest] = occurrences;

  const { data: parent, error: parentError } = await supabase
    .from('holidays')
    .insert({
      ...base,
      start_date: first.start_date,
      end_date: first.end_date,
      recurrence: values.recurrence,
      recurrence_until: values.recurrence === 'none' ? null : values.recurrence_until,
    })
    .select('id')
    .single();

  if (parentError) throw parentError;
  if (!parent) throw new Error('The event could not be saved.');

  try {
    if (rest.length > 0) {
      const { error } = await supabase.from('holidays').insert(
        rest.map((occurrence) => ({
          ...base,
          start_date: occurrence.start_date,
          end_date: occurrence.end_date,
          recurrence_parent_id: parent.id,
        })),
      );
      if (error) throw error;
    }

    const { data: ids, error: idsError } = await supabase
      .from('holidays')
      .select('id')
      .or(`id.eq.${parent.id},recurrence_parent_id.eq.${parent.id}`);
    if (idsError) throw idsError;

    await writeScope(
      supabase,
      schoolId,
      (ids ?? []).map((row) => row.id),
      values.class_ids,
      values.department_ids,
    );
  } catch (error) {
    // Cascades take the children and every scope row with the parent.
    await supabase.from('holidays').delete().eq('id', parent.id);
    throw error;
  }

  const cleared = await clearForLeave(supabase, schoolId, removals, values);
  return { id: parent.id, dates: occurrences.length, skipped: skipped.length, ...cleared };
}

/** "; cleared 2 working-day events from its dates: PTM (07 Dec) removed; …" for the audit line. */
function clearedSummary(removed: string[]): string {
  if (removed.length === 0) return '';
  return `; cleared ${removed.length} working-day ${removed.length === 1 ? 'event' : 'events'} from its dates: ${removed.join('; ')}`;
}

export async function createCalendarEvent(
  input: unknown,
): Promise<
  ActionResult<{ id: string; dates: number; skipped: number; removed: string[]; removeFailed: string | null }>
> {
  const result = await guardedAction(
    'timetable',
    calendarEventSchema,
    input,
    async (values, session) => {
      const supabase = await createClient();
      const written = await insertSeries(supabase, values, session.schoolId);

      await recordAudit({
        action: 'create',
        entityType: 'calendar_event',
        entityId: written.id,
        entityLabel: values.name,
        after: { ...values },
        summary:
          (written.dates > 1
            ? `Added "${values.name}" to the calendar on ${written.dates} dates`
            : `Added "${values.name}" to the calendar`) +
          (written.skipped > 0
            ? ` (${written.skipped} ${written.skipped === 1 ? 'date' : 'dates'} on leave days left out)`
            : '') +
          clearedSummary(written.removed),
      });

      /**
       * A closure is the one calendar entry families must be told about —
       * `academics.holiday_announced`, catalogued and fired by nothing.
       *
       * ── Only when it CLOSES the school ─────────────────────────────────
       * The catalogue's wording is specific: "the school will remain closed
       * on {{date}} on account of {{reason}}". Sports day and a PTM are also
       * calendar events and are not that, so the flag 0322 added is exactly
       * the right gate — and it is the same flag that stops the attendance
       * register, so a school that ticks it has already said this is a day
       * nobody comes in.
       *
       * ── Why this one is worth firing at all ────────────────────────────
       * It is rung 1 in `priority.ts` — the band that outranks a parent's own
       * channel preferences — and it is the only calendar event that does.
       * A parent who has switched off SMS has switched off the newsletter,
       * not the sentence telling them not to send their child tomorrow.
       *
       * Leave for some classes only goes to those classes' families (and a
       * department's staff) — see `closureRecipients`. Told to everybody, it
       * would announce the school shut to the families whose children are due
       * in.
       *
       * The FIRST date, not all of them. A week's closure is one announcement
       * naming when it starts; a message per occurrence would be seven texts
       * about one holiday, charged seven times.
       *
       * `updateCalendarEvent` fires the same alert on the two edits that are
       * news — the switch being ticked, and a declared closure's first date
       * moving — and on nothing else. It used to fire on neither, so a school
       * that declared the closure by editing an existing event announced it to
       * nobody.
       */
      if (values.closes_school) {
        notifyAlert('academics.holiday_announced', {
          entity: { type: 'calendar_event', id: written.id },
          vars: {
            date: formatDate(values.start_date),
            reason: values.name,
          },
          ...(await closureRecipients(supabase, values)),
        });
      }

      return written;
    },
  );

  await refresh();
  return result;
}

/**
 * Edit an event, or a whole series.
 *
 * The dates are rewritten wholesale — the old occurrences are deleted and the
 * rule is expanded again — rather than diffed. A diff would have to decide what
 * "the third Monday" means after the start date moved, and every answer to that
 * is a surprise to somebody. Deleting and rewriting says plainly: the series is
 * what the form now describes.
 *
 * The parent row keeps its id through all of this, so links, audit entries and
 * anything else pointing at the event still point at it.
 */
export async function updateCalendarEvent(
  id: string,
  input: unknown,
): Promise<
  ActionResult<{ dates: number; skipped: number; removed: string[]; removeFailed: string | null }>
> {
  const result = await guardedAction(
    'timetable',
    calendarEventSchema,
    input,
    async (values, session) => {
      const supabase = await createClient();

      const { data: before } = await supabase
        .from('holidays')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (!before) throw new Error('That event is no longer on the calendar.');
      if (before.recurrence_parent_id) {
        throw new Error(
          'That is one date of a repeating event. Edit the event itself, or delete just this date.',
        );
      }

      // Planned before anything is deleted: a refusal must leave the event as
      // it was, not with its later dates already gone.
      const { occurrences, skipped, removals } = await planOccurrences(supabase, values, id);

      // The later dates go first: they are regenerated below, and leaving them
      // would double the series rather than move it.
      const { error: pruneError } = await supabase
        .from('holidays')
        .delete()
        .eq('recurrence_parent_id', id);
      if (pruneError) throw pruneError;

      const base = eventColumns(values, session.schoolId);
      const [first, ...rest] = occurrences;

      const { error: updateError } = await supabase
        .from('holidays')
        .update({
          ...base,
          start_date: first.start_date,
          end_date: first.end_date,
          recurrence: values.recurrence,
          recurrence_until: values.recurrence === 'none' ? null : values.recurrence_until,
        })
        .eq('id', id);
      if (updateError) throw updateError;

      if (rest.length > 0) {
        const { error } = await supabase.from('holidays').insert(
          rest.map((occurrence) => ({
            ...base,
            start_date: occurrence.start_date,
            end_date: occurrence.end_date,
            recurrence_parent_id: id,
          })),
        );
        if (error) throw error;
      }

      // The audience is rewritten for the same reason the dates are: the new
      // occurrences have none at all, and the parent's may have changed.
      await supabase.from('holiday_classes').delete().eq('holiday_id', id);
      await supabase.from('holiday_departments').delete().eq('holiday_id', id);

      const { data: ids } = await supabase
        .from('holidays')
        .select('id')
        .or(`id.eq.${id},recurrence_parent_id.eq.${id}`);

      await writeScope(
        supabase,
        session.schoolId,
        (ids ?? []).map((row) => row.id),
        values.class_ids,
        values.department_ids,
      );

      const cleared = await clearForLeave(supabase, session.schoolId, removals, values);

      await recordAudit({
        action: 'update',
        entityType: 'calendar_event',
        entityId: id,
        entityLabel: values.name,
        before,
        after: { ...values },
        summary:
          `Updated "${values.name}" on the calendar` +
          (skipped.length > 0
            ? ` (${skipped.length} ${skipped.length === 1 ? 'date' : 'dates'} on leave days left out)`
            : '') +
          clearedSummary(cleared.removed),
      });

      /**
       * A closure declared by EDITING is still a closure, and this path
       * announced nothing at all.
       *
       * `createCalendarEvent` fires `academics.holiday_announced` when the
       * closure switch is on; this one did not, and the way a school actually
       * declares a closure is often the second half of a two-step: the Diwali
       * break is already on the calendar as an event, and the decision to shut
       * is taken later by opening it and ticking the switch. That edit sent
       * nobody the sentence "the school will remain closed on {{date}}" —
       * silently, since nothing in the UI claims a message was queued. The
       * only trace was the absence of a row in `communication_alert_log`.
       *
       * ── The two edits that are news, and nothing else ──────────────────
       *  * it did not close the school and now does — the announcement that
       *    was missing entirely;
       *  * it closed the school already and its FIRST DATE moved — families
       *    were told a date that is no longer the date, which is worse than
       *    not having been told.
       *
       * Everything else about a closure — a renamed reason, a colour, a new
       * audience, a changed horizon — deliberately sends nothing. This alert
       * is rung 1 in `priority.ts`, the band that outranks a parent's own
       * channel preferences, and it is charged per SMS: re-announcing on every
       * save would make it the thing families switch off, which is the one
       * message they must not be able to.
       *
       * Un-ticking the switch sends nothing either. "Ignore the last message,
       * the school is open after all" is a sentence the catalogue does not
       * have, and inventing one here would put wording nobody approved on the
       * one channel that cannot be refused. It belongs in the catalogue first.
       *
       * The FIRST date, as on the create path: a week's closure is one
       * announcement naming when it starts, not seven texts about one holiday.
       */
      const closureIsNew = values.closes_school && !before.closes_school;
      const closureMoved =
        values.closes_school && before.closes_school && first.start_date !== before.start_date;

      if (closureIsNew || closureMoved) {
        notifyAlert('academics.holiday_announced', {
          entity: { type: 'calendar_event', id },
          vars: {
            date: formatDate(first.start_date),
            reason: values.name,
          },
          ...(await closureRecipients(supabase, values)),
        });
      }

      return { dates: occurrences.length, skipped: skipped.length, ...cleared };
    },
  );

  await refresh();
  return result;
}

/**
 * Remove an event.
 *
 * Given a parent id this takes the whole series — the foreign key cascades to
 * the later dates and to every audience row. Given the id of a single
 * occurrence it removes only that date, which is how a school cancels one
 * week's assembly without dismantling the term's.
 */
export async function deleteCalendarEvent(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('timetable', 'edit');
    const supabase = await createClient();

    const { data: before } = await supabase.from('holidays').select('*').eq('id', id).maybeSingle();

    // Already gone. Reporting success is honest — the caller asked for it to be
    // absent and it is, and a second click on a slow connection is not an error.
    if (!before) return ok(null);

    const { count } = await supabase
      .from('holidays')
      .select('id', { count: 'exact', head: true })
      .eq('recurrence_parent_id', id);

    const { error } = await supabase.from('holidays').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteCalendarEvent' });

    const dates = (count ?? 0) + 1;
    await recordAudit({
      action: 'delete',
      entityType: 'calendar_event',
      entityId: id,
      entityLabel: before.name,
      before,
      summary: before.recurrence_parent_id
        ? `Removed one date of "${before.name}" from the calendar`
        : dates > 1
          ? `Removed "${before.name}" and its ${dates} dates from the calendar`
          : `Removed "${before.name}" from the calendar`,
    });

    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'dates' });
  } finally {
    await refresh();
  }
}

/**
 * Commit an uploaded sheet.
 *
 * The rows arrive already validated — the import dialog resolves class and
 * department names to ids in the browser and refuses to enable the button
 * while any row is bad — but they are parsed again here, because a server
 * action is a live endpoint and the browser is not a validator.
 *
 * Rows are written one series at a time rather than in one `insert`, since a
 * recurring row in the file expands to many and each needs its own parent. A
 * row that fails is reported by name and the rest still land: a school
 * uploading forty dates should not lose thirty-nine to one bad spelling.
 */
export async function importCalendarEvents(
  input: unknown,
): Promise<
  ActionResult<{ imported: number; dates: number; skipped: number; failures: string[] }>
> {
  const result = await guardedAction(
    'timetable',
    calendarImportSchema,
    input,
    async (values, session) => {
      const supabase = await createClient();
      const failures: string[] = [];
      let imported = 0;
      let dates = 0;
      let skipped = 0;

      /*
       * Leave first, then everything else.
       *
       * The leave rule refuses whichever of two clashing entries comes second,
       * so a file that declares Diwali on row 30 and a PTM on the same day on
       * row 3 would write the PTM and then refuse Diwali. Writing the leave rows
       * first makes the order of the file not matter: leave in the file wins
       * over an event in the same file, which is what the preview marked, so
       * this is the server agreeing with what the school was shown.
       */
      const ordered = [...values.rows].sort(
        (a, b) => Number(b.closes_school) - Number(a.closes_school),
      );

      for (const row of ordered) {
        try {
          const written = await insertSeries(
            supabase,
            {
              ...row,
              academic_session_id: values.academic_session_id,
              // An upload never clears events: that needs the list shown and agreed to.
              remove_event_ids: [],
            },
            session.schoolId,
          );
          imported += 1;
          dates += written.dates;
          skipped += written.skipped;
        } catch (error) {
          const reason = error instanceof Error ? error.message : 'could not be saved';
          failures.push(`${row.name} (${row.start_date}) — ${reason}`);
        }
      }

      await recordAudit({
        action: 'create',
        entityType: 'calendar_event',
        entityLabel: `${imported} calendar events`,
        after: { imported, dates, skipped, failed: failures.length },
        summary: `Imported ${imported} calendar ${imported === 1 ? 'event' : 'events'} (${dates} dates)`,
      });

      return { imported, dates, skipped, failures };
    },
  );

  await refresh();
  return result;
}
