import 'server-only';

import { headers } from 'next/headers';

import {
  STAFF_MODE_HEADER,
  STAFF_READ_ONLY_MESSAGE,
  parseStaffMode,
  type StaffMode,
} from '@/lib/auth/internal-staff';

/**
 * The SchoolRadar-team mode of THIS request, as the middleware decided it:
 * `read`, `write`, or null for everybody who is not an employee standing in a
 * school (0707).
 *
 * Outside a request (a script, a cron worker) there are no headers, and the
 * answer is null — those callers are not serving a person at all.
 */
export async function currentStaffMode(): Promise<StaffMode | null> {
  try {
    return parseStaffMode((await headers()).get(STAFF_MODE_HEADER));
  } catch {
    return null;
  }
}

/** Refuse a write early, with a sentence, before the database refuses it with a code. */
export async function assertNotStaffReadOnly(): Promise<void> {
  if ((await currentStaffMode()) === 'read') {
    throw new Error(STAFF_READ_ONLY_MESSAGE);
  }
}
