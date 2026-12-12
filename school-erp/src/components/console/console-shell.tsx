'use client';

import { useState, type ReactNode } from 'react';

import { ConsoleCommandProvider, type CommandTenant } from '@/components/console/console-command';
import { ConsoleHeader } from '@/components/console/console-header';
import { ConsoleSidebar } from '@/components/console/console-sidebar';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import type { ConsoleNavGroup } from '@/features/platform/navigation';
import type { OperatorRole } from '@/features/platform/permissions';
import { useLocalPreference } from '@/hooks/use-local-preference';
import { cn } from '@/lib/utils';

const COLLAPSED_KEY = 'eo.console.sidebarCollapsed';

interface ConsoleShellProps {
  operatorName: string;
  operatorEmail: string | null;
  role: OperatorRole;
  /** Permission-filtered on the server. */
  groups: ConsoleNavGroup[];
  recentTenants: CommandTenant[];
  canCreateTenant: boolean;
  children: ReactNode;
}

export function ConsoleShell({
  operatorName,
  operatorEmail,
  role,
  groups,
  recentTenants,
  canCreateTenant,
  children,
}: ConsoleShellProps) {
  const [storedCollapsed, setStoredCollapsed] = useLocalPreference(COLLAPSED_KEY, '0');
  const [mobileOpen, setMobileOpen] = useState(false);
  const collapsed = storedCollapsed === '1';

  function toggleCollapse() {
    setStoredCollapsed(collapsed ? '0' : '1');
  }

  return (
    <ConsoleCommandProvider
      groups={groups}
      tenants={recentTenants}
      canCreateTenant={canCreateTenant}
    >
      <div className="app-canvas flex min-h-dvh bg-background">
        <aside
          className={cn(
            'hidden shrink-0 border-r border-sidebar-border transition-[width] duration-200 lg:block',
            collapsed ? 'w-16' : 'w-[16.5rem]',
          )}
        >
          <div className="sticky top-0 h-dvh">
            <ConsoleSidebar groups={groups} role={role} collapsed={collapsed} />
          </div>
        </aside>

        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="left" className="w-[16.5rem] p-0">
            <SheetTitle className="sr-only">Console navigation</SheetTitle>
            <ConsoleSidebar
              groups={groups}
              role={role}
              collapsed={false}
              onNavigate={() => setMobileOpen(false)}
            />
          </SheetContent>
        </Sheet>

        <div className="flex min-w-0 flex-1 flex-col">
          <ConsoleHeader
            operatorName={operatorName}
            operatorEmail={operatorEmail}
            role={role}
            collapsed={collapsed}
            canCreateTenant={canCreateTenant}
            onToggleCollapse={toggleCollapse}
            onOpenMobileNav={() => setMobileOpen(true)}
          />

          <main className="workspace-content min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 2xl:px-10 3xl:px-12">
            <div className="mx-auto w-full max-w-[160rem]">{children}</div>
          </main>
        </div>
      </div>
    </ConsoleCommandProvider>
  );
}
