/**
 * The cookie that holds somebody on `/change-password` (0639).
 *
 * Set at sign-in, to the user id, when the school ticked "change at next
 * sign-in"; the proxy then sends every page there until it is cleared. Bound to
 * the user id so switching accounts in the same browser does not carry it
 * across. A plain module, because the proxy imports it and must not pull in the
 * service-role client.
 */
export const MUST_CHANGE_COOKIE = 'sr-must-change-password';

export const CHANGE_PASSWORD_ROUTE = '/change-password';

export const MUST_CHANGE_COOKIE_OPTIONS = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  maxAge: 60 * 60 * 24 * 30,
} as const;
