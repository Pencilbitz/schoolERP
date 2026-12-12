import type React from 'react';
import { notFound } from 'next/navigation';

import { MenuGrid } from '@/components/shared/menu-grid';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { SETTINGS_GROUPS } from '@/lib/navigation';

/**
 * One settings group, on its own page.
 *
 * The sidebar names the modules and stops there; this is what a module name
 * opens. The alternative was thirty-four rows in the menu, which made Settings
 * taller than the rest of the tree combined and gave a screen touched once a
 * year the same weight as the register opened every morning.
 *
 * Every group renders through this one component rather than through eight
 * hand-written pages, so a group added to `SETTINGS_GROUPS` needs a route file
 * and nothing else — and the page cannot disagree with the menu about what is
 * inside a group, because both read the same array.
 */
export async function SettingsGroupView({ slug, children }: { slug: string; children?: React.ReactNode }) {
  const session = await requirePage('settings');
  const group = SETTINGS_GROUPS.find((candidate) => candidate.slug === slug);

  // A slug with no group is a dead route, not an empty one. Rendering a bare
  // header for it would look like a group somebody had emptied out.
  if (!group) notFound();

  const entries = group.entries.filter((entry) =>
    canView({ role: session.role, permissions: session.permissions }, entry.page),
  );

  return (
    <>
      <PageHeader
        title={group.title}
        description={group.description}
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: group.title }]}
      />

      {entries.length === 0 ? (
        <EmptyState
          icon={group.icon}
          title={`Nothing in ${group.title} to configure`}
          description="Your role does not include access to any setting in this group. Contact an administrator if you need more."
        />
      ) : (
        <div className="aurora">
          <MenuGrid items={entries} variant="glass" />
        </div>
      )}
      
      {children}
    </>
  );
}
