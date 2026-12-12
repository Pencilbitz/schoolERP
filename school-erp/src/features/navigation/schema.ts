import { z } from 'zod';

import { NAV_GROUP_IDS } from '@/lib/navigation';
import { NAV_MODES } from '@/lib/navigation-prefs';

/**
 * What the menu editor is allowed to save.
 *
 * Separate from `actions.ts` because that module is `'use server'` and such a
 * module may export only async functions — see the note on
 * `features/school/schema.ts`.
 *
 * This is the narrow gate, not the safety net. The safety net is
 * `parseNavPrefs()`, which runs on the way OUT of the database and assumes
 * nothing about what is in the column: RLS lets a person write their own
 * profile row directly, so the value read back was never guaranteed to have
 * come through here.
 */

/**
 * A module href, and nothing else that could be one.
 *
 * These strings are stored and later compared against `PRIMARY_NAV` hrefs.
 * Nothing follows or renders them as a link — an unmatched href simply names no
 * module — but keeping the shape tight means a preference row cannot be used to
 * park arbitrary text in the profiles table.
 */
const href = z
  .string()
  .trim()
  .max(64)
  .regex(/^\/[a-z0-9-]+(\/[a-z0-9-]+)*$/, 'Not a module path');

/** Fifteen modules ship today; the cap is generous headroom, not a target. */
const hrefs = z.array(href).max(64);

export const navPrefsSchema = z.object({
  mode: z.enum(NAV_MODES),
  hidden: hrefs,
  order: hrefs,
  groups: z.record(href, z.enum(NAV_GROUP_IDS)),
});

export type NavPrefsInput = z.infer<typeof navPrefsSchema>;
