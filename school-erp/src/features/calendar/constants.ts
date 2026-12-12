import type { HolidayRecurrence, HolidayType } from '@/types/database';

/**
 * The kinds of thing a school year contains, and what each looks like.
 *
 * ── Why `closes` is a default and not a rule ────────────────────────────────
 * A school with a half-day sports morning still runs the register; a school
 * that gives the whole day off does not. Both call it a sports day. So the type
 * only SUGGESTS whether the school shuts — the switch on the form decides, and
 * `holidays.closes_school` is what the attendance predicate actually reads.
 * Migration 0322 exists because the old code inferred the behaviour from the
 * label, which is why a sports day could not be put on the calendar at all.
 */
export interface EventTypeMeta {
  value: HolidayType;
  label: string;
  /** Ticked by default on a new entry of this type. Always overridable. */
  closes: boolean;
  /** The swatch a new entry of this type starts on. */
  color: string;
  description: string;
}

export const EVENT_TYPES: readonly EventTypeMeta[] = [
  {
    value: 'holiday',
    label: 'Holiday',
    closes: true,
    color: '#ef4444',
    description: 'A declared closure. Attendance skips the day.',
  },
  {
    value: 'vacation',
    label: 'Vacation',
    closes: true,
    color: '#f97316',
    description: 'A long break, such as summer, winter or mid-term holidays.',
  },
  {
    value: 'optional',
    label: 'Optional holiday',
    closes: false,
    color: '#94a3b8',
    description: 'Observed by some. The school stays open and the register runs.',
  },
  {
    value: 'exam',
    label: 'Examination',
    closes: false,
    color: '#a855f7',
    description: 'An exam window. Classes still meet unless you say otherwise.',
  },
  {
    value: 'academic',
    label: 'Academic event',
    closes: false,
    color: '#0ea5e9',
    description: 'Orientation, a workshop, a field trip, results day.',
  },
  {
    value: 'sports',
    label: 'Sports',
    closes: false,
    color: '#22c55e',
    description: 'Sports day, a tournament, an inter-house match.',
  },
  {
    value: 'cultural',
    label: 'Cultural',
    closes: false,
    color: '#ec4899',
    description: 'Annual day, a festival celebration, a performance.',
  },
  {
    value: 'meeting',
    label: 'Meeting',
    closes: false,
    color: '#14b8a6',
    description: 'Parent-teacher meetings, staff meetings, a board sitting.',
  },
  {
    value: 'activity',
    label: 'Activity',
    closes: false,
    color: '#eab308',
    description: 'A club, an assembly, a recurring routine.',
  },
  {
    value: 'event',
    label: 'School event',
    closes: false,
    color: '#3b82f6',
    description: 'Anything else the whole school should know about.',
  },
  {
    value: 'other',
    label: 'Miscellaneous',
    closes: false,
    color: '#64748b',
    description: 'Uncategorised. Still shows on the calendar.',
  },
] as const;

export const EVENT_TYPE_META = new Map(EVENT_TYPES.map((meta) => [meta.value, meta]));

export function eventTypeLabel(type: HolidayType): string {
  return EVENT_TYPE_META.get(type)?.label ?? 'Event';
}

export function defaultColorFor(type: HolidayType): string {
  return EVENT_TYPE_META.get(type)?.color ?? '#64748b';
}

/**
 * The swatches the picker offers.
 *
 * A free colour input produces `#fdfdfd` on a white card and a calendar nobody
 * can read. These are the Tailwind 500s, which hold their contrast against both
 * themes, and a school that truly wants another can still type a hex.
 */
export const COLOR_SWATCHES: readonly { value: string; name: string }[] = [
  { value: '#ef4444', name: 'Red' },
  { value: '#f97316', name: 'Orange' },
  { value: '#eab308', name: 'Yellow' },
  { value: '#22c55e', name: 'Green' },
  { value: '#14b8a6', name: 'Teal' },
  { value: '#0ea5e9', name: 'Sky' },
  { value: '#3b82f6', name: 'Blue' },
  { value: '#6366f1', name: 'Indigo' },
  { value: '#a855f7', name: 'Purple' },
  { value: '#ec4899', name: 'Pink' },
  { value: '#78716c', name: 'Stone' },
  { value: '#64748b', name: 'Slate' },
] as const;

export const RECURRENCE_OPTIONS: readonly { value: HolidayRecurrence; label: string }[] = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
  { value: 'yearly', label: 'Every year' },
] as const;

export function recurrenceLabel(recurrence: HolidayRecurrence): string {
  return RECURRENCE_OPTIONS.find((option) => option.value === recurrence)?.label ?? 'Does not repeat';
}

/**
 * The most dates one series may generate.
 *
 * A weekly entry with a horizon set to 2099 by a slipped keystroke would
 * otherwise write four thousand rows into the calendar, and the person who did
 * it would have to delete them. The cap refuses the write and says so instead.
 */
export const MAX_OCCURRENCES = 260;
