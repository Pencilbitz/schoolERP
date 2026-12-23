import type { ReactNode } from 'react';

import { PageChip } from '@/components/layout/page-chip';
import { PageHeaderCrumbs } from '@/components/layout/page-trail-context';
import { cn } from '@/lib/utils';

export interface Crumb {
  label: string;
  href?: string;
}

interface PageHeaderProps {
  title: string;
  description?: string;
  breadcrumbs?: Crumb[];
  /** Rendered beside the title — a count, a status pill, a year marker. */
  badge?: ReactNode;
  help?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/**
 * Page chrome: trail, title block, action slot.
 *
 * There used to be a rule underneath, and it was described here as the point of
 * the component: a hairline saying where the chrome stops and the record
 * starts, because margins alone never quite manage it on a page with three
 * sections and a toolbar.
 *
 * The rule is gone because the thing it was drawing is now drawn by the
 * content. Every surface below this header is a card with its own rim and its
 * own shadow sitting on a tinted canvas, so the boundary between chrome and
 * record is stated by the first card's top edge — and a hairline immediately
 * above that edge is the same boundary drawn twice, 20px apart.
 *
 * The title takes the space the rule gave up: 1.5rem where it was 1.25rem, and
 * a page whose first line is a heading that size does not need underlining to
 * be found.
 *
 * The trail's separators used to be `text-border`, which is the colour of a
 * hairline on a card and not a colour anything is meant to be READ in: on the
 * tinted canvas they vanished outright, so "Attendance Register / Reports" ran
 * together as one phrase and the trail read like a mistake rather than like a
 * path. They are muted now rather than invisible — the console's own header has
 * drawn its chevrons at the same weight all along.
 *
 * Inside a shell the trail is no longer drawn here at all. The shell draws one
 * path for every page, on the same line as the back arrow (`BackLink`), and
 * this header hands it the `breadcrumbs` and `title` so the bar can name the
 * records the address alone cannot. Outside a shell the trail is drawn here as
 * before — see `PageHeaderCrumbs`.
 *
 * VisionBitz (2026-12-15): the title is bold and sits beside the page's chip
 * (`PageChip`, the menu entry's glyph in a gradient tile of its tone).
 */
export function PageHeader({
  title,
  description,
  breadcrumbs,
  badge,
  help,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <header className={cn('workspace-page-header space-y-2', className)}>
      <PageHeaderCrumbs crumbs={breadcrumbs} title={title} />

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-5">
        <div className="flex min-w-0 items-start gap-3.5 sm:flex-[1_1_16rem]">
          <PageChip className="max-sm:hidden" />
          <div className="min-w-0 space-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <h1 className="min-w-0 break-words text-balance text-[1.375rem] leading-tight font-bold tracking-[-0.02em] text-foreground sm:text-2xl sm:leading-8">
                {title}
              </h1>
              {badge}
              {help}
            </div>
            {description && (
              <p className="max-w-3xl break-words text-sm leading-relaxed text-pretty text-muted-foreground">{description}</p>
            )}
          </div>
        </div>
        {/* A <Button> that opens a dialog or menu (`asChild` under a trigger)
            carries the trigger's data-slot, `dialog-trigger` and the like,
            not `button`; it gets the same 44px on a phone, or it stands 12px
            shorter than the buttons beside it. */}
        {actions && (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-sm:[&_[data-slot=button]]:min-h-11 max-sm:[&_[data-slot$=-trigger]]:min-h-11">
            {actions}
          </div>
        )}
      </div>
    </header>
  );
}
