import { EVENT_TYPES, RECURRENCE_OPTIONS, COLOR_SWATCHES, defaultColorFor } from '@/features/calendar/constants';
import {
  judgeEntry,
  refusalOf,
  skippedSummary,
  type CalendarSpan,
  type NameBook,
} from '@/features/calendar/leave-days';
import { expandRecurrence } from '@/features/calendar/recurrence';
import type { CalendarImportRow } from '@/features/calendar/schema';
import type { HolidayRecurrence, HolidayType } from '@/types/database';

/**
 * Reading a school's spreadsheet as calendar entries.
 *
 * Deliberately client-safe and free of any Supabase or ExcelJS import: the
 * dialog runs this on every keystroke of the file picker so the school sees
 * which rows are wrong BEFORE anything is written, and the same function is the
 * one the commit path's zod schema then re-checks. One set of rules, two
 * callers, no chance of the preview and the import disagreeing.
 *
 * The input is a grid of strings — `lib/csv`'s `parseCsv` produces one from a
 * `.csv`, and the route in `api/calendar` produces one from a `.xlsx`. Neither
 * format is special-cased below.
 */

export interface ImportLookups {
  classes: { id: string; name: string }[];
  departments: { id: string; name: string }[];
}

/** One line of the file, judged. `values` is null exactly when `errors` is not empty. */
export interface ImportPreviewRow {
  /** 1-based, counting data rows only — what the person is told to go and look at. */
  line: number;
  /** Shown in the preview table whether or not the row is usable. */
  display: {
    name: string;
    type: string;
    dates: string;
    /** "Leave" or "Working day" — the column the leave rule turns on. */
    day: string;
    audience: string;
    repeats: string;
  };
  values: CalendarImportRow | null;
  errors: string[];
  /** Things that will still import, but not quite as written. */
  warnings: string[];
}

/** The header the template writes, and the only one that needs no guessing. */
export const TEMPLATE_HEADERS = [
  'Event',
  'Type',
  'From',
  'To',
  'Leave / working day',
  'Colour',
  'Repeats',
  'Repeat until',
  'Classes',
  'Departments',
  'Notes',
] as const;

/** What the template's Leave / working day dropdown offers. */
export const DAY_KIND_OPTIONS = ['Leave', 'Working day'] as const;

/**
 * What each header may also be called.
 *
 * A school that renames "Event" to "Occasion", or exports from another system,
 * should not have its file rejected wholesale for it. Matching is folded — case
 * and spacing removed — so `Repeat Until`, `repeat_until` and `repeatuntil` are
 * one thing.
 */
const HEADER_ALIASES: Record<string, string[]> = {
  name: ['event', 'name', 'title', 'occasion', 'eventname', 'description'],
  type: ['type', 'eventtype', 'category', 'kind'],
  from: ['from', 'startdate', 'start', 'date', 'fromdate'],
  to: ['to', 'enddate', 'end', 'todate', 'until'],
  // `closesschool` is what the template called this column before it said
  // "Leave / working day", and files made from the old template still arrive.
  closes: [
    'leaveworkingday',
    'leaveorworkingday',
    'leaveorworking',
    'daytype',
    'leave',
    'closesschool',
    'closes',
    'holiday',
    'schoolclosed',
    'isholiday',
    'noschool',
  ],
  color: ['colour', 'color', 'colourcode', 'colorcode'],
  repeats: ['repeats', 'recurrence', 'repeat', 'recurring', 'frequency'],
  repeatUntil: ['repeatuntil', 'recurrenceuntil', 'repeatstill', 'repeatend', 'recurrenceend'],
  classes: [
    'classes',
    'class',
    'classname',
    'classnames',
    'forclasses',
    'grades',
    'classsection',
    'classsections',
    'classandsection',
  ],
  departments: ['departments', 'department', 'dept', 'depts', 'fordepartments'],
  notes: ['notes', 'note', 'remarks', 'remark', 'details'],
};

/** Fold a header or a value for matching: lower case, letters and digits only. */
const fold = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Undo `csvCell`'s defusing.
 *
 * `lib/csv` prefixes anything starting `=`, `+`, `-` or `@` with an apostrophe
 * so a spreadsheet does not execute it. A file that made a round trip through
 * our own export therefore comes back with `'-` on those cells, and without
 * this the apostrophe becomes part of an event's name.
 */
const undefuse = (value: string) => (value.startsWith("'") ? value.slice(1) : value);

const cell = (row: string[], index: number): string =>
  index >= 0 ? undefuse((row[index] ?? '').trim()) : '';

/**
 * `dd/mm/yyyy`, `dd-mm-yyyy`, `yyyy-mm-dd` — and nothing ambiguous.
 *
 * Indian schools write day-first and Excel writes whatever the machine's locale
 * says, so both orders arrive. They are told apart structurally rather than
 * guessed at: a four-digit first component is a year, and anything else is a
 * day. `03/04/2026` is therefore 3 April, always, which is what the template
 * says and what the person filling it in meant.
 */
function readDate(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (iso) return pad(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const dmy = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/.exec(text);
  if (dmy) {
    const year = Number(dmy[3]);
    return pad(year < 100 ? 2000 + year : year, Number(dmy[2]), Number(dmy[1]));
  }

  return null;
}

function pad(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day);
  // Rejects 31 February rather than letting it roll into March.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const TYPE_BY_FOLD = new Map<string, HolidayType>(
  EVENT_TYPES.flatMap((meta) => [
    [fold(meta.value), meta.value] as const,
    [fold(meta.label), meta.value] as const,
  ]),
);

const RECURRENCE_BY_FOLD = new Map<string, HolidayRecurrence>([
  ...RECURRENCE_OPTIONS.flatMap((option) => [
    [fold(option.value), option.value] as const,
    [fold(option.label), option.value] as const,
  ]),
  // What people actually type.
  ['no', 'none'],
  ['once', 'none'],
  ['oneoff', 'none'],
  ['weekly', 'weekly'],
  ['everyweek', 'weekly'],
  ['monthly', 'monthly'],
  ['everymonth', 'monthly'],
  ['yearly', 'yearly'],
  ['annual', 'yearly'],
  ['annually', 'yearly'],
  ['everyyear', 'yearly'],
]);

const SWATCH_BY_FOLD = new Map(COLOR_SWATCHES.map((swatch) => [fold(swatch.name), swatch.value]));

const TRUE_WORDS = new Set([
  'leave',
  'leaveday',
  'leaveschoolclosed',
  'yes',
  'y',
  'true',
  '1',
  'closed',
  'schoolclosed',
  'holiday',
  'off',
]);
const FALSE_WORDS = new Set([
  'workingday',
  'working',
  'workday',
  'schoolopen',
  'no',
  'n',
  'false',
  '0',
  'open',
]);

/** Split an audience cell. Semicolons are what the template asks for; the rest are mercy. */
const splitNames = (value: string): string[] =>
  value
    .split(/[;|,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

/**
 * A grid, read as calendar entries.
 *
 * The header row is optional. A school that deletes it, or pastes columns out
 * of another sheet, gets positional reading in template order — which is the
 * order the template writes and the order the instructions state.
 */
export function readCalendarSheet(grid: string[][], lookups: ImportLookups): ImportPreviewRow[] {
  if (grid.length === 0) return [];

  const folded = grid[0].map((value) => fold(undefuse(value)));
  const at = (key: keyof typeof HEADER_ALIASES) =>
    folded.findIndex((value) => HEADER_ALIASES[key].includes(value));

  const nameAt = at('name');
  const hasHeader = nameAt !== -1 || at('from') !== -1;

  const columns = hasHeader
    ? {
        name: nameAt === -1 ? 0 : nameAt,
        type: at('type'),
        from: at('from'),
        to: at('to'),
        closes: at('closes'),
        color: at('color'),
        repeats: at('repeats'),
        repeatUntil: at('repeatUntil'),
        classes: at('classes'),
        departments: at('departments'),
        notes: at('notes'),
      }
    : { name: 0, type: 1, from: 2, to: 3, closes: 4, color: 5, repeats: 6, repeatUntil: 7, classes: 8, departments: 9, notes: 10 };

  const classByFold = new Map(lookups.classes.map((row) => [fold(row.name), row.id]));
  const departmentByFold = new Map(lookups.departments.map((row) => [fold(row.name), row.id]));

  const body = hasHeader ? grid.slice(1) : grid;

  return body.map((row, index) => readRow(row, index + 1, columns, classByFold, departmentByFold, lookups));
}

type Columns = Record<
  'name' | 'type' | 'from' | 'to' | 'closes' | 'color' | 'repeats' | 'repeatUntil' | 'classes' | 'departments' | 'notes',
  number
>;

function readRow(
  row: string[],
  line: number,
  columns: Columns,
  classByFold: Map<string, string>,
  departmentByFold: Map<string, string>,
  lookups: ImportLookups,
): ImportPreviewRow {
  const errors: string[] = [];

  const name = cell(row, columns.name);
  if (!name) errors.push('The event needs a name');
  if (name.length > 80) errors.push('The name is longer than 80 characters');

  const rawType = cell(row, columns.type);
  const type = rawType ? TYPE_BY_FOLD.get(fold(rawType)) : 'event';
  if (!type) {
    errors.push(`"${rawType}" is not a type. Use one of: ${EVENT_TYPES.map((m) => m.label).join(', ')}`);
  }

  const rawFrom = cell(row, columns.from);
  const from = readDate(rawFrom);
  if (!rawFrom) errors.push('A start date is required');
  else if (!from) errors.push(`"${rawFrom}" is not a date. Use dd/mm/yyyy or yyyy-mm-dd`);

  const rawTo = cell(row, columns.to);
  // A blank "To" is a one-day event, which is most of them. Repeating the start
  // date is what the column means, not a value the school has to type twice.
  const to = rawTo ? readDate(rawTo) : from;
  if (rawTo && !to) errors.push(`"${rawTo}" is not a date. Use dd/mm/yyyy or yyyy-mm-dd`);
  if (from && to && to < from) errors.push('The end date falls before the start date');

  const meta = type ? EVENT_TYPES.find((m) => m.value === type) : undefined;

  const rawCloses = cell(row, columns.closes);
  let closes = meta?.closes ?? false;
  if (rawCloses) {
    const folded = fold(rawCloses);
    if (TRUE_WORDS.has(folded)) closes = true;
    else if (FALSE_WORDS.has(folded)) closes = false;
    else errors.push(`"${rawCloses}" is not Leave or Working day`);
  }

  const rawColor = cell(row, columns.color);
  let color = type ? defaultColorFor(type) : '#64748b';
  if (rawColor) {
    const hex = /^#?[0-9a-fA-F]{6}$/.test(rawColor)
      ? `#${rawColor.replace('#', '').toLowerCase()}`
      : SWATCH_BY_FOLD.get(fold(rawColor));
    if (hex) color = hex;
    else errors.push(`"${rawColor}" is not a colour. Use a hex like #22c55e, or a name like Green`);
  }

  const rawRepeats = cell(row, columns.repeats);
  const repeats = rawRepeats ? RECURRENCE_BY_FOLD.get(fold(rawRepeats)) : 'none';
  if (!repeats) errors.push(`"${rawRepeats}" is not a repeat. Use Weekly, Monthly, Yearly or leave it blank`);

  const rawUntil = cell(row, columns.repeatUntil);
  const until = rawUntil ? readDate(rawUntil) : null;
  if (rawUntil && !until) errors.push(`"${rawUntil}" is not a date. Use dd/mm/yyyy or yyyy-mm-dd`);
  if (repeats && repeats !== 'none' && !until) errors.push('A repeating event needs a "Repeat until" date');
  if (repeats === 'none' && until) {
    errors.push('There is a "Repeat until" date but the event does not repeat');
  }
  if (until && from && until < from) errors.push('"Repeat until" falls before the start date');

  const classNames = splitNames(cell(row, columns.classes));
  const classIds: string[] = [];
  for (const label of classNames) {
    const id = classByFold.get(fold(label));
    if (id) classIds.push(id);
    else {
      errors.push(
        `No class called "${label}". This year has: ${lookups.classes.map((c) => c.name).join(', ') || 'no classes yet'}`,
      );
    }
  }

  const departmentNames = splitNames(cell(row, columns.departments));
  const departmentIds: string[] = [];
  for (const label of departmentNames) {
    const id = departmentByFold.get(fold(label));
    if (id) departmentIds.push(id);
    else {
      errors.push(
        `No department called "${label}". The school has: ${lookups.departments.map((d) => d.name).join(', ') || 'no departments yet'}`,
      );
    }
  }

  const notes = cell(row, columns.notes).slice(0, 300) || null;

  const audience = [
    ...classNames,
    ...departmentNames,
  ].join(', ');

  const display = {
    name: name || '—',
    type: meta?.label ?? rawType ?? '—',
    dates: from ? (to && to !== from ? `${from} → ${to}` : from) : rawFrom || '—',
    day: closes ? 'Leave' : 'Working day',
    audience: audience || 'Whole school',
    repeats:
      repeats && repeats !== 'none'
        ? `${RECURRENCE_OPTIONS.find((o) => o.value === repeats)?.label} until ${until ?? '?'}`
        : 'Once',
  };

  if (errors.length > 0 || !type || !from || !to || !repeats) {
    return {
      line,
      display,
      values: null,
      errors: errors.length > 0 ? errors : ['This row could not be read'],
      warnings: [],
    };
  }

  return {
    line,
    display,
    values: {
      name,
      holiday_type: type,
      start_date: from,
      end_date: to,
      color,
      closes_school: closes,
      recurrence: repeats,
      recurrence_until: repeats === 'none' ? null : until,
      description: notes,
      class_ids: classIds,
      department_ids: departmentIds,
    },
    errors: [],
    warnings: [],
  };
}

/**
 * The leave rule, applied to a judged sheet.
 *
 * Kept apart from `readCalendarSheet` because it needs to know what is already
 * on the calendar, and reading a row should not.
 *
 *  * A leave row over a working-day event already saved, for the same classes,
 *    is an error naming the event.
 *  * A working-day row on leave for its classes is an error when it is a
 *    one-off; a repeating one keeps its other dates and says which it leaves
 *    out. Leave in the FILE counts as much as leave already saved: the commit
 *    writes the file's leave rows first, so the working-day row would be
 *    refused there anyway, and the school should see that here rather than in
 *    a list of failures afterwards.
 */
export function applyCalendarRule(
  rows: ImportPreviewRow[],
  existing: readonly CalendarSpan[],
  names?: NameBook,
): ImportPreviewRow[] {
  const fromFile: CalendarSpan[] = rows.flatMap((row) => {
    const values = row.values;
    if (!values?.closes_school) return [];
    return expandRecurrence(
      values.start_date,
      values.end_date,
      values.recurrence,
      values.recurrence_until,
    ).map((occurrence) => ({
      name: values.name,
      ...occurrence,
      leave: true,
      classIds: values.class_ids,
      departmentIds: values.department_ids,
    }));
  });

  // Leave rows meet only what is saved; working-day rows meet the file's leave too.
  const forLeave = existing;
  const forWorking = [...existing, ...fromFile];

  return rows.map((row) => {
    const values = row.values;
    if (!values) return row;

    const entry = {
      leave: values.closes_school,
      repeats: values.recurrence !== 'none',
      classIds: values.class_ids,
      departmentIds: values.department_ids,
    };
    const occurrences = expandRecurrence(
      values.start_date,
      values.end_date,
      values.recurrence,
      values.recurrence_until,
    );
    const verdict = judgeEntry(entry, occurrences, entry.leave ? forLeave : forWorking);

    if (verdict.kind !== 'ok') {
      return { ...row, values: null, errors: [refusalOf(verdict, entry, names) ?? 'Those dates are not free.'] };
    }
    if (verdict.skipped.length === 0) return row;
    return { ...row, warnings: [...row.warnings, skippedSummary(verdict.skipped)] };
  });
}
