import Link from 'next/link';

import {
  Building2,
  KeyRound,
  ScrollText,
  ShieldAlert,
} from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import {
  AUDIT_DEFAULT_DAYS,
  AUDIT_ROW_CAP,
  listPlatformAudit,
  parseAuditAction,
  summariseAudit,
  type ActorScope,
} from '@/features/platform/audit/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';

import { AuditFilterBar } from './audit-filters';

export const metadata = { title: 'Activity log' };

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * What the platform did, across every school.
 *
 * This exists because of 0146. The console can now reach into any tenant and
 * change the credentials its messages and money travel through. Those changes
 * are recorded in each school's own audit book (0147) — which is right, and is
 * also invisible from here: a school sees its one row, and nobody sees the
 * shape. "One operator opened thirty schools' payment keys in four minutes" is
 * a sentence no per-school screen can say.
 *
 * So the default view is operators only, newest first, with credential and
 * money changes counted separately at the top.
 */
export default async function AuditPage({ searchParams }: PageProps<'/master/audit'>) {
  await requireModule('audit', 'view');
  const params = await searchParams;

  const actorScope: ActorScope = one(params.actor) === 'everyone' ? 'everyone' : 'operators';
  const days = Number(one(params.days)) || AUDIT_DEFAULT_DAYS;

  const entries = await listPlatformAudit({
    q: one(params.q),
    action: parseAuditAction(one(params.action)),
    schoolId: one(params.school),
    actorScope,
    days,
  });

  const summary = summariseAudit(entries);

  const stats: StatItem[] = [
    {
      key: 'total',
      label: 'Entries',
      value: formatNumber(summary.total),
      hint: `Last ${days} days${summary.total >= AUDIT_ROW_CAP ? ` · capped at ${AUDIT_ROW_CAP}` : ''}`,
      icon: ScrollText,
      tone: 'primary',
    },
    {
      key: 'platform',
      label: 'By the platform',
      value: formatNumber(summary.byPlatform),
      hint: 'Operators reaching into a school',
      icon: ShieldAlert,
      tone: 'warning',
    },
    {
      key: 'schools',
      label: 'Schools touched',
      value: formatNumber(summary.schoolsTouched),
      icon: Building2,
      tone: 'info',
    },
    {
      key: 'sensitive',
      label: 'Login details and payments',
      value: formatNumber(summary.sensitive),
      hint: 'Integrations, gateways, subscriptions, roles',
      icon: KeyRound,
      tone: 'destructive',
      invertDelta: true,
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="audit"
        title="Activity log"
        description="Every change our team made inside a school — and, if you ask for it, everything the schools did themselves."
      />

      <StatStrip items={stats} module="audit" />

      <AuditFilterBar
        actions={summary.actions}
        schools={summary.schools}
        actorScope={actorScope}
        days={days}
      />

      {summary.total >= AUDIT_ROW_CAP && (
        <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm">
          Showing the most recent {AUDIT_ROW_CAP} entries. Narrow the range or the filters to be
          sure you are seeing everything — this list is truncated, not complete.
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">When</th>
              <th scope="col" className="px-4 py-2 font-medium">Who</th>
              <th scope="col" className="px-4 py-2 font-medium">School</th>
              <th scope="col" className="px-4 py-2 font-medium">What changed</th>
            </tr>
          </thead>
          <tbody>
            {entries.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-muted-foreground">
                  Nothing recorded in this range.
                  {actorScope === 'operators' && ' Try “Everyone” to include the schools’ own changes.'}
                </td>
              </tr>
            )}

            {entries.map((entry) => (
              <tr key={entry.id} className="border-b align-top last:border-0 hover:bg-accent/50">
                <td className="whitespace-nowrap px-4 py-2">
                  <div>{formatRelative(entry.createdAt)}</div>
                  <div className="text-xs text-muted-foreground" title={formatDateTime(entry.createdAt)}>
                    {formatDateTime(entry.createdAt)}
                  </div>
                </td>

                <td className="px-4 py-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium">{entry.actorName ?? 'Unknown'}</span>
                    {entry.byPlatform && (
                      <span className="rounded bg-warning-subtle px-1.5 py-0.5 text-[0.625rem] font-medium text-warning">
                        Platform
                      </span>
                    )}
                  </div>
                  {entry.ip && <div className="text-xs text-muted-foreground">{entry.ip}</div>}
                </td>

                <td className="px-4 py-2">
                  <Link
                    href={`/master/tenants/${entry.schoolId}`}
                    className="hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {entry.schoolName}
                  </Link>
                  <div className="text-xs text-muted-foreground">{entry.schoolCode}</div>
                </td>

                <td className="px-4 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[0.625rem] font-medium uppercase',
                        entry.action === 'delete'
                          ? 'bg-destructive-subtle text-destructive'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {entry.action}
                    </span>
                    <span className="text-muted-foreground">{entry.entityType}</span>
                  </div>
                  <div>{entry.summary ?? entry.entityLabel ?? '—'}</div>
                  <ChangeDiff changes={entry.changes} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        This reads the audit trail the product already keeps. The hash-chained,
        tamper-evident version with rollback is written up in
        docs/architecture/super-admin/10-audit-logs.md and is not built. So
        treat this as a record, not as proof.
      </p>
    </div>
  );
}

/**
 * The field-level diff, when there is one.
 *
 * `log_audit` already stripped the keys that did not move, so everything here
 * is a real change. Secrets never reach this table — both credential save paths
 * pass config only — so there is nothing to redact, and nothing that would be
 * safe to render if there were.
 */
function ChangeDiff({ changes }: { changes: { before?: Record<string, unknown>; after?: Record<string, unknown> } }) {
  const keys = Object.keys(changes.after ?? changes.before ?? {});
  if (keys.length === 0) return null;

  return (
    <dl className="mt-1 space-y-0.5 text-xs">
      {keys.slice(0, 6).map((key) => (
        <div key={key} className="flex flex-wrap gap-1">
          <dt className="text-muted-foreground">{key}:</dt>
          <dd className="flex flex-wrap gap-1">
            <span className="text-muted-foreground line-through">
              {render(changes.before?.[key])}
            </span>
            <span aria-hidden>→</span>
            <span>{render(changes.after?.[key])}</span>
          </dd>
        </div>
      ))}
      {keys.length > 6 && (
        <div className="text-muted-foreground">…and {keys.length - 6} more fields</div>
      )}
    </dl>
  );
}

function render(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value === '' ? '—' : value;
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  return JSON.stringify(value);
}
