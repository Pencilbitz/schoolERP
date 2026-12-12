'use client';

import { Check, Minus, TriangleAlert } from '@/components/icon-set';

import { MenuGrid } from '@/components/shared/menu-grid';
import { cn } from '@/lib/utils';

import { COMMUNICATION_SETTINGS, type CommunicationSettingKey } from './settings-catalogue';
import type { CommunicationSettingStatus, CommunicationSettingsStatus } from './settings-status';

const STATUS_STYLE = {
  on: { className: 'border-success/40 bg-success-subtle text-success-strong', icon: Check },
  off: { className: 'border-border bg-muted text-muted-foreground', icon: Minus },
  attention: { className: 'border-warning/45 bg-warning-subtle text-warning-strong', icon: TriangleAlert },
} as const;

export function CommunicationSettingsCards({
  status,
  visibleKeys,
}: {
  status: CommunicationSettingsStatus;
  visibleKeys: CommunicationSettingKey[];
}) {
  const sections = COMMUNICATION_SETTINGS.map((section) => ({
    ...section,
    entries: section.entries.filter((entry) => visibleKeys.includes(entry.key)),
  })).filter((section) => section.entries.length > 0);

  return (
    <div className="aurora space-y-5">
      {sections.map((section) => (
        <section key={section.slug} id={`communication-${section.slug}`} className="scroll-mt-20 space-y-2">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold tracking-tight">{section.title}</h2>
            <p className="text-sm text-muted-foreground">{section.description}</p>
          </div>
          <MenuGrid
            variant="glass"
            items={section.entries.map((entry) => {
              const current = status[entry.key];
              return {
                ...entry,
                href: entry.href ?? '',
                disabled: entry.href === null,
                badge: entry.href === null ? entry.badge ?? 'Coming next' : undefined,
                detail: entry.href && current ? <StatusPill status={current} /> : undefined,
              };
            })}
          />
        </section>
      ))}
    </div>
  );
}

function StatusPill({ status }: { status: CommunicationSettingStatus }) {
  const { className, icon: Glyph } = STATUS_STYLE[status.tone];
  return (
    <span className={cn('mt-1.5 inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium', className)}>
      <Glyph className="size-3 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{status.label}</span>
    </span>
  );
}
