import { MenuGrid } from '@/components/shared/menu-grid';

import { FEE_SETTINGS } from './settings-catalogue';

export function FeeSettingsCards() {
  return (
    <div className="aurora space-y-5">
      {FEE_SETTINGS.map((section) => (
        <section
          key={section.slug}
          id={`fees-${section.slug}`}
          aria-labelledby={`fees-heading-${section.slug}`}
          className="scroll-mt-20 space-y-2"
        >
          <div className="space-y-0.5">
            <h2 id={`fees-heading-${section.slug}`} className="text-base font-semibold tracking-tight">
              {section.title}
            </h2>
            <p className="text-sm text-muted-foreground">{section.description}</p>
            {section.sequence && (
              <p className="text-sm text-muted-foreground">{section.sequence}</p>
            )}
          </div>

          <MenuGrid
            variant="glass"
            items={section.entries.map((entry) => ({
              ...entry,
              href: entry.href ?? '',
              disabled: entry.href === null,
              badge: entry.href === null ? entry.badge ?? 'Coming next' : entry.badge,
            }))}
          />
        </section>
      ))}
    </div>
  );
}
