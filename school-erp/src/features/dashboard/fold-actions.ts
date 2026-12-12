'use server';

import { cookies } from 'next/headers';

import {
  DASHBOARD_FOLD_COOKIE,
  FOLD_KEY_PATTERN,
  parseFolds,
  serialiseFolds,
} from '@/lib/dashboard-folds';

const YEAR = 60 * 60 * 24 * 365;

/**
 * Remembers that somebody folded a stretch of their dashboard shut.
 *
 * Deliberately ungated, for the same reason `saveDashboardLayout` is: there is
 * nothing here to protect. The value is a list of band names this browser wants
 * folded, it is read by nothing but the band component, and every panel inside
 * a band is separately gated by the page that renders it. Folding a band you
 * are allowed to see reveals nothing; naming one reveals nothing either.
 *
 * `httpOnly` all the same, so nothing in the page can read it out of
 * `document.cookie`, and `lax` so it survives a normal navigation back into the
 * app.
 *
 * One key per call rather than the whole set. Two bands can be folded in the
 * same breath on a slow connection, and a call that posted the reader's whole
 * set would make the second write undo the first.
 */
export async function setSectionFolded(key: string, folded: boolean): Promise<void> {
  if (!FOLD_KEY_PATTERN.test(key)) return;

  const store = await cookies();
  const current = parseFolds(store.get(DASHBOARD_FOLD_COOKIE)?.value);

  if (folded) current.add(key);
  else current.delete(key);

  const value = serialiseFolds(current);

  // Nothing folded is the default, so it is stored as no cookie at all — a
  // reader who opens everything back up stops carrying one.
  if (!value) {
    store.delete(DASHBOARD_FOLD_COOKIE);
    return;
  }

  store.set(DASHBOARD_FOLD_COOKIE, value, {
    path: '/',
    maxAge: YEAR,
    sameSite: 'lax',
    httpOnly: true,
  });
}
