import Link from 'next/link';

import { ArrowRight, ChevronRight, ShieldCheck, ShieldOff, Users } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { ApprovalLevelView } from '@/features/leave/config/queries';

/**
 * Every leave approval chain, on the hub.
 *
 * ── Why this is read-only now ────────────────────────────────────────────────
 * It used to list the leave POLICIES and edit their chains in place. Since 0516
 * a chain belongs to the school, a department or one person — not a policy —
 * and since 0521 nothing reads `leave_policy_approvers` at all. The editor that
 * was here went on working, saving levels to a table the router had stopped
 * consulting: somebody could rearrange a chain, get a success toast, and change
 * nothing about where a request went. A dead control that reports success is
 * worse than no control.
 *
 * So the hub does what its own comment always said it did — "the hub is a door,
 * not a copy". It shows every chain this school has, and the door is Leave
 * setup's Approvals tab, which is the one place they are edited.
 *
 * ── Grouped broadest-first ───────────────────────────────────────────────────
 * The school chain, then the departments that replace it, then the people who
 * replace both. That is the order they take effect in reverse, and reading it
 * this way round is how somebody works out which one applies to them: start at
 * the default, then look for your exception.
 */
export function LeaveChainsPanel({ levels }: { levels: ApprovalLevelView[] }) {
  if (levels.length === 0) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title="No approval chain yet"
        description="No approval steps are set up. Leave requests go to the person's manager for a decision."
        action={
          <Button asChild size="sm">
            <Link href="/settings/leave?tab=approvals">
              Set a chain
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        }
        className="border-0 bg-transparent py-10"
      />
    );
  }

  // One entry per chain, its levels in order. A Map keeps insertion order, and
  // the rows arrive sorted by level from the query.
  const chains = new Map<string, { whose: string; scope: string; steps: ApprovalLevelView[] }>();
  for (const row of levels) {
    const key = `${row.scope}:${row.scopeDepartmentId ?? row.scopeStaffId ?? 'all'}`;
    const held = chains.get(key);
    if (held) held.steps.push(row);
    else chains.set(key, { whose: row.whose, scope: row.scope, steps: [row] });
  }

  const rank = { school: 0, department: 1, staff: 2 } as const;
  const ordered = [...chains.values()].sort(
    (a, b) =>
      rank[a.scope as keyof typeof rank] - rank[b.scope as keyof typeof rank] ||
      a.whose.localeCompare(b.whose),
  );

  return (
    <div className="space-y-3">
      {ordered.map((chain) => (
        <div
          key={`${chain.scope}-${chain.whose}`}
          className="rounded-lg border border-border p-3 transition-colors hover:border-border/60"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {chain.whose}
                {chain.scope === 'school' ? (
                  <Badge variant="secondary">Everybody</Badge>
                ) : chain.scope === 'department' ? (
                  <Badge variant="outline">Department</Badge>
                ) : (
                  <Badge variant="outline">One person</Badge>
                )}
              </p>
              {chain.scope !== 'school' && (
                <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Users className="size-3.5" aria-hidden />
                  Replaces the school chain for them
                </p>
              )}
            </div>
          </div>

          {/* The chain as the ladder it is, rather than a count. "Reporting
              head → HR" is the fact somebody came to check; "2 levels" is a
              number they would then have to open a dialog to read. */}
          <div className="mt-2.5">
            <ol className="flex flex-wrap items-center gap-1.5">
              {chain.steps.map((step, index) => (
                <li key={step.id} className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface/60 px-2 py-1 text-xs">
                    <span className="text-muted-foreground tabular-nums">{index + 1}</span>
                    {step.approver}
                  </span>
                  {index < chain.steps.length - 1 && (
                    <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
                  )}
                </li>
              ))}
            </ol>
          </div>
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <ShieldOff className="size-3.5" aria-hidden />
          Anyone without a chain of their own follows the school&rsquo;s chain.
        </p>
        <Button asChild size="sm" variant="outline" className="ml-auto">
          <Link href="/settings/leave?tab=approvals">
            Edit chains
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </Button>
      </div>
    </div>
  );
}
