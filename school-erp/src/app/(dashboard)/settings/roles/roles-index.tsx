'use client';

import {
  ChevronRight,
  KeyRound,
  Lock,
  Plus,
  Search,
  ShieldCheck,
  Users,
  UsersRound,
} from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Figure, Meter } from '@/components/shared/board-atoms';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { accessModules } from '@/features/access/role-catalogue';
import { ink, wash } from '@/lib/hue';
import { cn } from '@/lib/utils';
import type { RoleScope } from '@/types/database';
import { RoleDialog } from './role-dialog';
import type { RoleWithGrants } from './rows';

/** The hue each vocabulary is drawn in — Users & Access for staff, the portal's for parents. */
const SCOPE_HUE: Record<RoleScope, number> = { staff: 285, parent: 320 };

interface ScopeTab {
  scope: RoleScope;
  label: string;
  blurb: string;
}

const SCOPE_TABS: ScopeTab[] = [
  {
    scope: 'staff',
    label: 'Staff roles',
    blurb:
      'Ticked against the dashboard modules. Everyone who signs in at the front of the app holds one.',
  },
  {
    scope: 'parent',
    label: 'Parent roles',
    blurb:
      'Ticked against the family portal’s pages. The same grants are enforced in the database, so removing one hides the page AND refuses the rows behind it.',
  },
];

/**
 * The roster.
 *
 * ── Why a table and not the rail it used to be ────────────────────────────
 * The rail showed a name and a line of two figures, and everything a person
 * comes here to compare — who has the most reach, which roles nobody is on,
 * which of them can sign things off — was a click away, one role at a time.
 * Twelve roles side by side in one column answers those at a glance, and the
 * reach bar is the column that makes "the Receptionist can see two thirds of
 * the app" a thing somebody notices without going looking for it.
 */
export function RolesIndex({
  roles,
  canEdit,
}: {
  roles: RoleWithGrants[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [scope, setScope] = useState<RoleScope>('staff');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);

  const tab = SCOPE_TABS.find((entry) => entry.scope === scope) ?? SCOPE_TABS[0];
  const hue = SCOPE_HUE[scope];

  /** Every page in this vocabulary — the denominator the reach bar is read against. */
  const catalogueSize = useMemo(
    () => accessModules(scope).reduce((total, module) => total + module.items.length, 0),
    [scope],
  );

  const inScope = useMemo(
    () =>
      roles.filter((role) =>
        scope === 'parent' ? role.scope === 'parent' : role.scope !== 'parent',
      ),
    [roles, scope],
  );

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return inScope;
    return inScope.filter(
      (role) =>
        role.name.toLowerCase().includes(needle) ||
        (role.description ?? '').toLowerCase().includes(needle),
    );
  }, [inScope, query]);

  const assigned = inScope.reduce((total, role) => total + role.userCount, 0);
  const unused = inScope.filter((role) => role.userCount === 0).length;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Figure
          icon={ShieldCheck}
          tone="primary"
          value={inScope.length}
          label={tab.label}
          hint={scope === 'staff' ? 'Ticked against the dashboard' : 'Ticked against the portal'}
        />
        <Figure
          icon={UsersRound}
          tone="info"
          value={assigned}
          label="People on them"
          hint="Logins holding a role of this kind"
        />
        <Figure
          icon={KeyRound}
          tone="neutral"
          value={catalogueSize}
          label="Pages to grant"
          hint="The whole vocabulary a role can hold"
        />
        <Figure
          icon={Users}
          tone={unused > 0 ? 'warning' : 'success'}
          value={unused}
          label="Held by nobody"
          hint={unused > 0 ? 'Defined, and nobody is on it' : 'Every role has somebody on it'}
        />
      </div>

      <section className="surface-card overflow-hidden">
        <nav
          className="flex items-center gap-5 overflow-x-auto border-b border-border px-4 sm:gap-6 sm:px-5"
          aria-label="Which vocabulary to list"
        >
          {SCOPE_TABS.map((entry) => {
            const on = entry.scope === scope;
            const count = roles.filter((role) =>
              entry.scope === 'parent' ? role.scope === 'parent' : role.scope !== 'parent',
            ).length;
            return (
              <button
                key={entry.scope}
                type="button"
                onClick={() => setScope(entry.scope)}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  '-mb-px flex shrink-0 items-center gap-2 border-b-2 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
                  on
                    ? 'text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
                style={on ? { borderBottomColor: ink(SCOPE_HUE[entry.scope]) } : undefined}
              >
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: ink(SCOPE_HUE[entry.scope], on ? 1 : 0.4) }}
                  aria-hidden
                />
                {entry.label}
                <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
              </button>
            );
          })}
        </nav>

        <div
          className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5 sm:px-5"
          style={wash(hue)}
        >
          <p className="min-w-[14rem] flex-1 text-sm text-muted-foreground">{tab.blurb}</p>
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search roles"
              aria-label="Search roles"
              className="pl-8"
            />
          </div>
          {canEdit && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              New role
            </Button>
          )}
        </div>

        {shown.length === 0 ? (
          <div className="p-4 sm:p-5">
            <EmptyState
              icon={ShieldCheck}
              title={query ? 'No role matches that' : `No ${tab.label.toLowerCase()} yet`}
              description={
                query
                  ? 'Try part of the name, or clear the search.'
                  : 'Create a role, then open it and say which modules it may reach.'
              }
              action={
                query ? (
                  <Button variant="outline" onClick={() => setQuery('')}>
                    Clear search
                  </Button>
                ) : canEdit ? (
                  <Button onClick={() => setCreating(true)}>
                    <Plus className="size-4" aria-hidden />
                    New role
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((role) => {
              const granted = Object.values(role.permissions).filter((g) => g.can_view).length;
              const approves = Object.values(role.permissions).filter((g) => g.can_approve).length;
              const full = role.is_system && role.scope !== 'parent';

              return (
                <li key={role.id}>
                  <Link
                    href={`/settings/roles/${role.id}`}
                    className="flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-accent/40 sm:px-5"
                  >
                    <span
                      className="nav-chip flex size-10 shrink-0 items-center justify-center rounded-lg"
                      style={{ '--nav-h': hue } as React.CSSProperties}
                      aria-hidden
                    >
                      {role.is_system ? (
                        <Lock className="size-5" />
                      ) : (
                        <ShieldCheck className="size-5" />
                      )}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium">{role.name}</span>
                        {role.is_system && <Badge variant="secondary">System</Badge>}
                        {approves > 0 && (
                          <Badge variant="warning">
                            Signs off {approves} page{approves === 1 ? '' : 's'}
                          </Badge>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-sm text-muted-foreground">
                        {role.description ?? 'No description'}
                      </span>
                    </span>

                    <span className="hidden w-28 shrink-0 text-sm sm:block">
                      <span className="block font-medium tabular-nums">{role.userCount}</span>
                      <span className="block text-xs text-muted-foreground">
                        {role.userCount === 1 ? 'person' : 'people'}
                      </span>
                    </span>

                    <span className="hidden w-40 shrink-0 md:block">
                      {full ? (
                        <Badge variant="success">Unrestricted</Badge>
                      ) : (
                        <>
                          <Meter done={granted} total={catalogueSize} tone="primary" />
                          <span className="mt-1 block text-xs text-muted-foreground tabular-nums">
                            {granted} of {catalogueSize} pages
                          </span>
                        </>
                      )}
                    </span>

                    <ChevronRight
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <RoleDialog
        open={creating}
        record={null}
        scope={scope}
        onClose={() => setCreating(false)}
        onCreated={(id) => router.push(`/settings/roles/${id}`)}
      />
    </div>
  );
}
