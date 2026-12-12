import { KeyRound, Percent, ShieldCheck, Users } from '@/components/icon-set';
import Link from 'next/link';

import { can } from '@/lib/auth/permissions';
import { requireSession } from '@/lib/auth/session';
import { formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import { inFeeYear } from './year-scope';
import { getAcademicYear } from '@/lib/academic-year';

/**
 * The three things a school does with concessions, as three tabs.
 *
 * Links rather than client state: each is a route, so a shared link opens the
 * tab it names and the back button steps between them. A tab strip that only
 * exists in memory sends everybody who bookmarks "Approve" to "Master".
 *
 * Approve is last and separate in meaning: the first two build and hand out
 * concessions, the third is the second signature on money being given away.
 *
 * ── Why the strip counts ───────────────────────────────────────────────────
 * A pending concession discounts nothing and looks like nothing: the clerk who
 * raised it has moved on, and the person who can sign for it has no reason to
 * open a tab that was silent the last four times. So the queue says its own
 * length, in amber, on every screen in the module — which is the only place a
 * school will reliably see it.
 *
 * The counts are three head-only queries. They return a number and no rows, so
 * this stays the same cost whether the school has assigned four concessions or
 * four thousand.
 */
const TABS = [
  {
    key: 'master',
    label: 'Concession master',
    href: '/fees/concessions',
    icon: Percent,
    hint: 'concessions in use',
  },
  {
    key: 'assign',
    label: 'Assign concession',
    href: '/fees/concessions/assign',
    icon: Users,
    hint: 'granted to students',
  },
  {
    key: 'approve',
    label: 'Approve concession',
    href: '/fees/concessions/approve',
    icon: ShieldCheck,
    hint: 'waiting for a signature',
  },
  /**
   * Who may sign — its own tab, and not everybody's.
   *
   * It is a different kind of screen from the three before it: those are the
   * school's money, this is the school's access. It is shown only to somebody
   * who may read the roles matrix, because RLS answers everybody else with
   * their own role alone (0016) and a tab that opens onto one row is worse
   * than a tab that is not there.
   *
   * Hiding is not the gate. The route re-checks the grant on every request —
   * a hidden link is a courtesy, not a permission.
   */
  {
    key: 'approvers',
    label: 'Who can approve',
    href: '/fees/concessions/approvers',
    icon: KeyRound,
    hint: 'people may sign',
  },
] as const;

export async function ConcessionTabs({
  active,
}: {
  active: 'master' | 'assign' | 'approve' | 'approvers';
}) {
  const supabase = await createClient();
  const session = await requireSession();
  const mayReadRoles = can(
    { role: session.role, permissions: session.permissions },
    'roles',
    'view',
  );

  const [{ count: defined }, { count: granted }, { count: waiting }] = await Promise.all([
    // The schemes the school maintains — not the one-off discounts raised at a
    // counter, which are assignments wearing a scheme's clothes (0334).
    inFeeYear(
      supabase
        .from('fee_concessions')
        .select('id', { count: 'exact', head: true })
        .is('archived_at', null)
        .eq('is_adhoc', false),
      (await getAcademicYear()).selected?.id ?? null,
    ),
    supabase
      .from('student_fee_concessions')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'approved'),
    supabase
      .from('student_fee_concessions')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending'),
  ]);

  const counts: Record<(typeof TABS)[number]['key'], number | null> = {
    master: defined ?? 0,
    assign: granted ?? 0,
    approve: waiting ?? 0,
    // The approvers tab counts nothing here: its figure is a headcount of
    // people, which costs two more queries and is on the tab's own screen.
    approvers: null,
  };

  const shown = TABS.filter((tab) => tab.key !== 'approvers' || mayReadRoles);

  return (
    <nav
      aria-label="Concessions"
      className="flex flex-wrap gap-1 rounded-lg border border-border bg-surface p-1"
    >
      {shown.map((tab) => {
        const on = tab.key === active;
        const count = counts[tab.key];
        // Only the approval queue is coloured by its own count. "Twelve
        // concessions defined" is a fact; "twelve waiting" is a job nobody has
        // done, and the two should not look alike.
        const urgent = tab.key === 'approve' && (count ?? 0) > 0;
        const Icon = tab.icon;

        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={on ? 'page' : undefined}
            className={cn(
              'flex flex-1 items-center justify-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors sm:flex-none',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              on
                ? 'bg-card text-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
          >
            <Icon
              className={cn('size-4 shrink-0', on ? 'text-primary-strong' : 'opacity-70')}
              aria-hidden
            />
            <span className="truncate">{tab.label}</span>
            {count !== null && (
              <span
                title={`${formatNumber(count)} ${tab.hint}`}
                className={cn(
                  'min-w-5 rounded-full px-1.5 py-0.5 text-center text-[0.6875rem] leading-none font-semibold tabular-nums',
                  urgent
                    ? 'bg-warning text-warning-foreground'
                    : on
                      ? 'bg-primary-subtle text-primary-subtle-foreground'
                      : 'bg-muted text-muted-foreground',
                )}
              >
                {formatNumber(count)}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
