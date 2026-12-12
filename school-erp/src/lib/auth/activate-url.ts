import 'server-only';

import { headers } from 'next/headers';

/**
 * The absolute `/activate` address on the host the administrator is using.
 *
 * Put in the email that carries a new login's OTP (the SMS template has no room
 * for a link). The administrator's own host is the right one: on a tenant
 * subdomain it is the school's own address, which is where its families sign in.
 */
export async function activateUrl(): Promise<string> {
  const list = await headers();
  const origin = list.get('origin');
  if (origin) return `${origin}/activate`;

  const host = list.get('x-forwarded-host') ?? list.get('host');
  const proto = list.get('x-forwarded-proto') ?? 'https';
  return host ? `${proto}://${host}/activate` : '/activate';
}

/**
 * The sign-in page on the same host as the request — the link a credential SMS
 * or email carries. Same reasoning as `activateUrl`: the host the administrator
 * is using is the school's own address.
 */
export async function loginUrl(): Promise<string> {
  const activate = await activateUrl();
  return activate.replace(/\/activate$/, '/login');
}
