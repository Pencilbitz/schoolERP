import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format';
import type { ActivityEntry } from '@/features/dashboard/activity';
import type { AuditAction } from '@/types/database';

/**
 * What changed, and who changed it.
 *
 * ── Why the trail rather than a per-module "recent" list ────────────────────
 * The page already shows the newest admission enquiries, and a second panel of
 * the newest receipts and a third of the newest staff edits is how a dashboard
 * turns into nine lists nobody finishes. `audit_logs` is the one place every
 * module already writes to, so a single strip covers all of them and stays
 * covering them when a module is added.
 *
 * Gated by the caller on the `audit_logs` grant — this is who-did-what, and it
 * is not for everybody who can open the dashboard.
 *
 * ── The verb carries the state, not a colour chip ───────────────────────────
 * "Deleted" and "Approved" are different in kind, not in severity, and a row of
 * green and red pills down a timeline reads as a fault list. So each row wears
 * its action as a quiet word and the colour is spent only where the action is
 * destructive or is a sign-off, which are the two a reader scans for.
 */

const ACTION_LABELS: Record<AuditAction, string> = {
  create: 'Created',
  update: 'Updated',
  delete: 'Deleted',
  restore: 'Restored',
  approve: 'Approved',
  reject: 'Rejected',
  submit: 'Submitted',
  lock: 'Locked',
  unlock: 'Unlocked',
  publish: 'Published',
  unpublish: 'Unpublished',
};

const ACTION_TONES: Partial<Record<AuditAction, string>> = {
  delete: 'text-destructive',
  reject: 'text-destructive',
  approve: 'text-success-strong',
  publish: 'text-success-strong',
};

export function ActivityFeed({ entries }: { entries: ActivityEntry[] }) {
  if (entries.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        Nothing has been changed yet. Edits across every module appear here as
        they happen.
      </p>
    );
  }

  return (
    <ol className="space-y-3">
      {entries.map((entry) => (
        <li key={entry.id} className="flex gap-3">
          {/* The rail. A 1px line through a 6px dot rather than a full timeline
              component: this is eight rows in a narrow column, and anything
              heavier costs more width than the text it is decorating. */}
          <span className="relative flex w-1.5 shrink-0 justify-center" aria-hidden>
            <span className="absolute inset-y-0 w-px bg-border/70" />
            <span className="relative mt-1.5 size-1.5 rounded-full bg-border ring-2 ring-background" />
          </span>

          <div className="min-w-0 flex-1 pb-0.5">
            <p className="truncate text-sm text-foreground">{entry.title}</p>
            <p className="truncate text-xs text-muted-foreground">
              <span className={cn('font-medium', ACTION_TONES[entry.action])}>
                {ACTION_LABELS[entry.action] ?? entry.action}
              </span>
              {' · '}
              {entry.entity}
              {' · '}
              {entry.actor}
            </p>
          </div>

          <time
            dateTime={entry.at}
            className="shrink-0 text-xs whitespace-nowrap text-muted-foreground"
          >
            {formatRelative(entry.at)}
          </time>
        </li>
      ))}
    </ol>
  );
}
