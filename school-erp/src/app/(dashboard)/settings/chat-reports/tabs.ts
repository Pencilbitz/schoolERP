/**
 * The two halves of chat moderation, and the colour each is drawn in.
 *
 * ── Why no runtime directive on this file ──────────────────────────────────
 * The server page reads `?tab=` and decides what to load; the rail in the
 * browser builds the links from the same list. A guard exported from a
 * `'use client'` module crosses the boundary as a *reference* rather than a
 * function, and `isModerationTab(x)` would fail at runtime with "is not a
 * function". Same shape, and the same reason, as `features/access/approval-hub`.
 *
 * ── Why two tabs and not two screens ───────────────────────────────────────
 * They are one loop. A word on the list produces rows in the queue; a run of
 * rows in the queue that are all the same innocent word is the signal to go and
 * change it. Splitting them put the cause on one screen and the effect on
 * another, and the person reading the effect had no reason to suspect the cause
 * existed.
 */

export const MODERATION_TABS = ['queue', 'words'] as const;

export type ModerationTab = (typeof MODERATION_TABS)[number];

export function isModerationTab(value: string | null | undefined): value is ModerationTab {
  return Boolean(value) && (MODERATION_TABS as readonly string[]).includes(value as string);
}

export interface ModerationTabDef {
  key: ModerationTab;
  label: string;
  blurb: string;
  /**
   * Fed to `.nav-chip`'s `--nav-h` and to `lib/hue`'s crown and wash.
   *
   * Ember for the queue and indigo for the word list: the queue is where a
   * person's complaint is waiting to be answered, the word list is machinery.
   * Lightness and chroma are held constant by `lib/hue`, so neither reads as
   * the "selected" one purely by being brighter.
   */
  hue: number;
}

export const MODERATION_TAB_DEFS: ModerationTabDef[] = [
  {
    key: 'queue',
    label: 'Review queue',
    blurb:
      'Messages a person reported, and messages the word list flagged by itself. Open one to read what was said around it before you decide.',
    hue: 25,
  },
  {
    key: 'words',
    label: 'Word list',
    blurb:
      'A blocked word is refused as the sender presses send. A flagged word goes through and lands in the queue for someone to read.',
    hue: 265,
  },
];

export const MODERATION_TAB_BY_KEY: Record<ModerationTab, ModerationTabDef> = Object.fromEntries(
  MODERATION_TAB_DEFS.map((tab) => [tab.key, tab]),
) as Record<ModerationTab, ModerationTabDef>;
