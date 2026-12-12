/**
 * Which tab of the shift setup screen, and the guard that narrows `?tab=` onto
 * it.
 *
 * A runtime value with no `'use client'` on it: the server page reads the
 * parameter and decides which panel to build, and a guard imported across a
 * client boundary is a reference rather than a function.
 */

export const SHIFT_TABS = ['shifts', 'roster'] as const;
export type ShiftTab = (typeof SHIFT_TABS)[number];

export function isShiftTab(value: string | null | undefined): value is ShiftTab {
  return Boolean(value) && (SHIFT_TABS as readonly string[]).includes(value as string);
}

export const SHIFT_TAB_DESCRIPTIONS: Record<ShiftTab, string> = {
  shifts:
    'When each duty starts and ends, and how much grace sits either side. Also how short a day has to be before it stops counting as a full one.',
  roster:
    'Who works which shift, and from when. A change hands over on a date rather than rewriting the months already recorded.',
};
