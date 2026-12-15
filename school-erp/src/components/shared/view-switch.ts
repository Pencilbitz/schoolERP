import { cn } from '@/lib/utils';

/**
 * The Table / Cards switch, one look on every screen that offers both.
 *
 * Classes rather than a component because the screens hold the view in three
 * different places — the URL (a server-rendered `<Link>`), client state (a
 * `<button>`) and local storage (a radio group) — and the behaviour belongs
 * to each screen. What has to match is how it looks: a paper frame, the
 * chosen view a solid navy pill with its icon, the other one quiet.
 */
export const viewSwitchFrame =
  'inline-flex shrink-0 items-center gap-1 rounded-card border border-card-border bg-card p-0.5 shadow-[var(--card-shadow)]';

export function viewSwitchItem(active: boolean, className?: string) {
  return cn(
    'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
    'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
    active
      ? 'bg-primary text-primary-foreground'
      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
    className,
  );
}
