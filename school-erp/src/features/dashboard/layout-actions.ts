'use server';

import { cookies } from 'next/headers';

import {
  DASHBOARD_LAYOUT_COOKIE_PREFIX,
  serialiseLayout,
  type SavedLayout,
} from '@/lib/dashboard-layout';

const YEAR = 60 * 60 * 24 * 365;

/**
 * Remembers how somebody arranged a dashboard.
 *
 * Deliberately ungated. There is no tenant check and no permission check
 * because there is nothing here to protect: the value is a list of widget names
 * this browser wants in a certain order, it is read by nothing but the layout
 * code, and every widget it can name is separately gated by the page that
 * renders it. Hiding a panel you are not allowed to see was already the case;
 * naming one does not reveal it.
 *
 * `httpOnly` all the same, so nothing in the page can read another dashboard's
 * preference out of `document.cookie`, and `lax` so it survives a normal
 * navigation back into the app.
 */
export async function saveDashboardLayout(key: string, layout: SavedLayout): Promise<void> {
  // The key names a cookie, so it may only ever be a plain slug.
  if (!/^[a-z0-9-]{1,32}$/.test(key)) return;

  const store = await cookies();
  const value = serialiseLayout(layout);

  if (!value) {
    store.delete(`${DASHBOARD_LAYOUT_COOKIE_PREFIX}${key}`);
    return;
  }

  store.set(`${DASHBOARD_LAYOUT_COOKIE_PREFIX}${key}`, value, {
    path: '/',
    maxAge: YEAR,
    sameSite: 'lax',
    httpOnly: true,
  });
}
