'use client';

/**
 * The modules this person opened most recently, newest first.
 *
 * Kept in `localStorage` rather than on the profile: it is a convenience, not a
 * setting. It is per-device by nature — the machine at the fee counter and the
 * one in the principal's office are used for different work — and writing a
 * row to the database on every navigation to power a four-tile shortcut is
 * rent nobody agreed to pay.
 *
 * Stores hrefs only. Labels, icons and tints are resolved against the caller's
 * OWN permitted nav on read, so a module that was visited and later revoked
 * simply stops appearing, and nothing here can widen what someone may open.
 */
const STORAGE_KEY = 'edu-erp:recent-modules';

/** Four is what fits one row at the launcher's narrowest, and what the eye takes in at a glance. */
export const RECENT_MODULE_LIMIT = 4;

/** How many we keep, so a module dropping out of the visible four can come back without a fresh visit. */
const HISTORY_LIMIT = 12;

export function readRecentModules(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === 'string').slice(0, HISTORY_LIMIT);
  } catch {
    // Private browsing, a quota refusal, or somebody else's malformed value
    // under the same key — a shortcut row is never worth throwing for.
    return [];
  }
}

/** Moves `href` to the front, de-duplicated. Returns the new list so a caller can render it without re-reading. */
export function rememberRecentModule(href: string): string[] {
  const next = [href, ...readRecentModules().filter((value) => value !== href)].slice(0, HISTORY_LIMIT);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Same reasoning as the read: best effort.
    }
  }
  return next;
}
