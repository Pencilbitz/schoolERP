import { CalendarRange, IndianRupee, Megaphone, Stamp } from '@/components/icon-set';
import type { AppIcon } from '@/components/icon-set';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { type ApprovalTab, type ApprovalTabDef } from '@/features/access/approval-hub';
import { chip, crown, wash } from '@/lib/hue';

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

/**
 * The page's title and a row of tiles, one per section below.
 *
 * The tiles were tabs; every section is on the page now, so they are a map of
 * it instead. Each one jumps to its section and carries that section's state
 * ("Nothing waits", "Off"), so the whole picture can be read before scrolling.
 */
export function ApprovalsHeader({
  sections,
  summary,
}: {
  sections: ApprovalTabDef[];
  summary: Partial<Record<ApprovalTab, ApprovalSummary>>;
}) {
  return (
    <div className="space-y-3">
      <PageHeader
        title="Approvals"
        description="Every rule about who has to agree to something, on one page."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Approvals' }]}
      />
      <nav aria-label="Approval settings" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {sections.map((section) => {
          const Icon = TAB_ICONS[section.key];
          const figure = summary[section.key];
          return (
            <a
              key={section.key}
              href={`#${section.key}`}
              className="flex min-w-0 items-start gap-2.5 rounded-none border border-card-border bg-card p-2.5 transition-colors hover:border-primary/40 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none"
            >
              <span className="nav-chip grid size-8 shrink-0 place-items-center rounded-md" style={chip(section.hue)}>
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{section.label}</span>
                {figure && (
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {figure.value} · {figure.hint}
                  </span>
                )}
              </span>
            </a>
          );
        })}
      </nav>
    </div>
  );
}

/**
 * One area's rules: its heading, what it decides, a link to the module's own
 * setup where it has one, then the module's own editor.
 */
export function ApprovalSection({
  section,
  children,
}: {
  section: ApprovalTabDef;
  children: React.ReactNode;
}) {
  const Icon = TAB_ICONS[section.key];
  return (
    <section id={section.key} aria-labelledby={`${section.key}-title`} className="scroll-mt-24 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-border pb-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="nav-chip mt-0.5 grid size-8 shrink-0 place-items-center rounded-md" style={chip(section.hue)}>
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id={`${section.key}-title`} className="text-base leading-tight font-semibold">
              {section.label}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{section.description}</p>
          </div>
        </div>
        {section.alsoAt && (
          <Link href={section.alsoAt.href} className="settings-section-link">
            {section.alsoAt.readOnly ? 'Edit in ' : 'Open '}
            {section.alsoAt.label}
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

/** What a section shows while its own data is still on the way. */
export function ApprovalSectionLoading() {
  return (
    <div className="surface-card space-y-3 p-4 sm:p-5" aria-busy>
      <div className="h-4 w-1/3 animate-pulse bg-muted" />
      <div className="h-3 w-2/3 animate-pulse bg-muted" />
      <div className="h-24 animate-pulse bg-muted/60" />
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
