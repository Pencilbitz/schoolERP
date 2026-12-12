import type { Metadata } from 'next';

import { MenuGrid, type MenuItem } from '@/components/shared/menu-grid';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { INVENTORY_SETTINGS } from '@/features/inventory/settings-catalogue';
import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Inventory settings' };

/**
 * Everything a school configures about inventory, on one page.
 *
 * Same shape as `/settings/fees` — see that page's comment for why this gets
 * its own sectioned view instead of the generic `SETTINGS_GROUPS` grid, and
 * why unbuilt settings are shown greyed and badged rather than left out.
 */
export default async function InventorySettingsPage() {
  const session = await requirePage('settings');
  const access = { role: session.role, permissions: session.permissions };

  const allowed = canView(access, 'inventory');

  return (
    <>
      <PageHeader
        title="Inventory Settings"
        description="Set up items, stores, purchases, stock tasks and print forms."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Inventory' }]}
      />

      {!allowed ? (
        <EmptyState
          title="No stock settings here"
          description="Your role does not include access to inventory settings. Contact an administrator if you need it."
        />
      ) : (
        <div className="aurora space-y-5">
          {INVENTORY_SETTINGS.map((section) => (
            <section key={section.title} className="space-y-2">
              <div>
                <h2 className="text-base font-semibold tracking-tight">{section.title}</h2>
                <p className="text-sm text-muted-foreground">{section.description}</p>
              </div>

              <MenuGrid
                items={section.entries.map(
                  (entry): MenuItem => ({
                    href: entry.href ?? '',
                    title: entry.title,
                    description: entry.description,
                    icon: entry.icon,
                    tone: entry.tone,
                    disabled: entry.href === null,
                    badge: entry.href === null ? 'Coming next' : undefined,
                  }),
                )}
                variant="glass"
              />
            </section>
          ))}
        </div>
      )}
    </>
  );
}
