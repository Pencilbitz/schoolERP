import { CalendarRange, IndianRupee, Megaphone, Stamp } from '@/components/icon-set';
import type { AppIcon } from '@/components/icon-set';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import {
  APPROVAL_TAB_BY_KEY,
  type ApprovalTab,
  type ApprovalTabDef,
} from '@/features/access/approval-hub';
import { chip, crown, wash } from '@/lib/hue';
import { cn } from '@/lib/utils';

const TAB_ICONS: Record<ApprovalTab, AppIcon> = {
  acts: Stamp,
  fees: IndianRupee,
  messages: Megaphone,
  leave: CalendarRange,
};

export interface ApprovalSummary {
  value: string;
  hint: string;
}

export function ApprovalsHeader({
  active,
  tabs,
  summary,
}: {
  active: ApprovalTab;
  tabs: ApprovalTabDef[];
  summary: Partial<Record<ApprovalTab, ApprovalSummary>>;
}) {
  const current = APPROVAL_TAB_BY_KEY[active];

  return (
    <div className="space-y-3">
      <PageHeader
        title="Approvals"
        description={current.description}
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Approvals' }]}
        actions={current.alsoAt && (
          <Link href={current.alsoAt.href} className="settings-section-link">
            {current.alsoAt.readOnly ? 'Edit in ' : 'Open '}{current.alsoAt.label}
          </Link>
        )}
      />
      <nav aria-label="Approval settings" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {tabs.map((tab) => {
          const Icon = TAB_ICONS[tab.key];
          const figure = summary[tab.key];
          const selected = tab.key === active;
          return (
            <Link
              key={tab.key}
              href={tab.key === 'acts' ? '/settings/approvals' : `/settings/approvals?tab=${tab.key}`}
              scroll={false}
              aria-current={selected ? 'page' : undefined}
              className={cn(
                'flex min-w-0 items-start gap-2.5 rounded-none border bg-card p-2.5 transition-colors hover:border-primary/40 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none',
                selected ? 'border-primary bg-primary/5' : 'border-card-border',
              )}
            >
              <span className="nav-chip grid size-8 shrink-0 place-items-center rounded-md" style={chip(tab.hue)}>
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{tab.label}</span>
                {figure && (
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {figure.value} · {figure.hint}
                  </span>
                )}
              </span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function ApprovalPanel({
  hue,
  title,
  hint,
  children,
}: {
  hue: number;
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <section className="surface-card overflow-hidden">
      <div className="h-[3px] w-full" style={crown(hue)} aria-hidden />
      <div className="border-b border-border px-4 py-3.5 sm:px-5" style={wash(hue)}>
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}
