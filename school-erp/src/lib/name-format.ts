/**
 * Name helpers with no dependencies at all.
 *
 * Split out of `lib/format.ts` because that module imports date-fns at the top,
 * and a client component that wanted only `initials()` for an avatar shipped
 * the date library with it — the saved-accounts list did exactly that on the
 * sign-in page. `format.ts` re-exports both, so existing imports are unchanged;
 * code on a page that must stay light imports from here.
 */

export function initials(name: string | null | undefined): string {
  if (!name) return '?';
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function titleCase(value: string): string {
  return value.replace(/[_-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
