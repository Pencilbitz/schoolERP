import { Suspense, type ReactNode } from 'react';

import { ConsoleShell } from '@/components/console/console-shell';
import { CONSOLE_NAV } from '@/features/platform/navigation';
import { can } from '@/features/platform/permissions';
import { listTenants } from '@/features/platform/tenants/queries';
import { requireOperator } from '@/lib/platform/auth';
import { ConsoleBackLink } from '@/components/console/console-back-link';
import { NavTrailRecorder } from '@/components/layout/nav-trail';

/**
 * The platform console shell.
 *
 * Deliberately unbranded: an operator must always be able to tell whose console
 * they are in, so tenant logos and tenant theming never reach this tree. The
 * navigation is filtered here, on the server, so a destination the operator may
 * not open never reaches the client at all.
 */
export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const operator = await requireOperator();
  const access = { role: operator.role };

  const groups = CONSOLE_NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => can(access, item.module, 'view')),
  })).filter((group) => group.items.length > 0);

  // Feeds the command palette, so ⌘K is useful before a single keystroke.
  const tenants = can(access, 'tenants', 'view') ? await listTenants() : [];
  const recentTenants = tenants.slice(0, 8).map((tenant) => ({
    id: tenant.id,
    name: tenant.name,
    code: tenant.code,
    status: tenant.status,
  }));

  return (
    <ConsoleShell
      operatorName={operator.fullName}
      operatorEmail={operator.email}
      role={operator.role}
      groups={groups}
      recentTenants={recentTenants}
      canCreateTenant={can(access, 'tenants', 'create')}
    >
      {/* Suspense because the back link and the trail recorder read the query string. Every route under
          this shell is dynamic today (auth reads cookies), so this costs nothing —
          but without it, the day any page here becomes statically renderable, an
          unwrapped `useSearchParams` would silently deopt the WHOLE page to client
          rendering, and it would present as a mystery, not as a back-arrow bug. */}
      <Suspense fallback={null}>
        <NavTrailRecorder />
        <ConsoleBackLink />
      </Suspense>
      {children}
    </ConsoleShell>
  );
}
