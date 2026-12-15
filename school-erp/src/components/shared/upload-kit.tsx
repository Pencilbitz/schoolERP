import Link from 'next/link';
import type { ReactNode } from 'react';

import type { AppIcon } from '@/components/icon-set';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

/**
 * The pieces every upload screen is drawn from (2026-12-15).
 *
 * Students, staff, health, immunisations, photographs, attendance, marks,
 * remarks, transport: nine screens that do one job — a file goes in, every row
 * is checked, nothing is written until somebody has looked. They were nine
 * hand-made layouts, each with its own idea of a box, a dropzone and a warning,
 * so a clerk who had learnt one had learnt nothing about the next. They now
 * share these, and the stateful halves (the step track, the dropzone) in
 * `upload-kit-client.tsx`.
 *
 * Nothing here holds state or fetches; it is all shape. Server components can
 * render every piece in this file.
 *
 * The vocabulary: a paper frame; a short gold rule beside a title (red or amber
 * when the panel is about failures or warnings); the ledger header — gold wash
 * over a gold rule — on anything that lists rows; a 3px accent edge on notices.
 */

/** The paper frame, for a box that is not an `UploadPanel`. */
export const UPLOAD_FRAME = 'border border-paper-border bg-paper rounded-xl shadow-[var(--paper-shadow)]';

/** The ledger heading for a list drawn with divs rather than a `<table>`. */
export const UPLOAD_HEAD =
  'border-b-2 border-gold bg-gold-wash text-[0.78125rem] font-semibold text-primary-strong';

/** A body row in such a list — the same hover the tables have. */
export const UPLOAD_ROW =
  'border-b border-border/70 transition-colors last:border-b-0 hover:bg-surface';

type PanelTone = 'danger' | 'warning';

/** The short rule beside a title. Gold unless the panel is about trouble. */
export function TitleRule({ tone, className }: { tone?: PanelTone; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'mt-[0.2rem] h-4 w-[3px] shrink-0',
        tone === 'danger' ? 'bg-destructive' : tone === 'warning' ? 'bg-warning' : 'bg-gold',
        className,
      )}
    />
  );
}

/**
 * A titled box. Every step of every upload screen is one of these, so the
 * screens share a shape even though what they hold — radio cards, a dropzone,
 * a scrolling list of failed rows — has nothing else in common.
 */
export function UploadPanel({
  title,
  description,
  badge,
  tone,
  actions,
  icon: Icon,
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** A count, in a pill at the right. */
  badge?: ReactNode;
  tone?: PanelTone;
  /** Buttons at the right of the header, after the badge. */
  actions?: ReactNode;
  /** A glyph in place of the gold rule, for a panel that is one of a set of doors. */
  icon?: AppIcon;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={cn('overflow-hidden', UPLOAD_FRAME, className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b border-border/70 px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 flex-[1_1_16rem] gap-2.5">
          {Icon ? (
            <span className="flex size-9 shrink-0 items-center justify-center bg-primary-subtle text-primary-subtle-foreground">
              <Icon className="size-4.5" aria-hidden />
            </span>
          ) : (
            <TitleRule tone={tone} />
          )}
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-[0.9375rem] leading-snug font-semibold text-foreground">{title}</h2>
            {description && <p className="text-sm text-pretty text-muted-foreground">{description}</p>}
          </div>
        </div>
        {(badge || actions) && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {badge && (
              <span
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums',
                  tone === 'danger' && 'bg-destructive-subtle text-destructive',
                  tone === 'warning' && 'bg-warning-subtle text-warning-strong',
                  !tone && 'bg-muted text-muted-foreground',
                )}
              >
                {badge}
              </span>
            )}
            {actions}
          </div>
        )}
      </header>
      {children}
    </section>
  );
}

/** The grey band a panel ends on, holding its buttons. */
export function UploadPanelFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 border-t border-border/70 bg-surface/60 px-4 py-3 sm:px-5',
        className,
      )}
    >
      {children}
    </div>
  );
}

export type NoticeTone = 'warning' | 'danger' | 'success' | 'info';

const NOTICE_TONES: Record<NoticeTone, string> = {
  warning: 'border-warning/40 border-l-warning bg-warning-subtle',
  danger: 'border-destructive/40 border-l-destructive bg-destructive-subtle',
  success: 'border-success/40 border-l-success bg-success-subtle',
  info: 'border-info/35 border-l-info bg-info-subtle',
};

/** A line the reader must not miss. The colour is the left edge, not the whole box. */
export function UploadNotice({
  tone,
  icon: Icon,
  className,
  children,
}: {
  tone: NoticeTone;
  icon?: AppIcon;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex items-start gap-2.5 border border-l-[3px] px-4 py-3 text-sm text-foreground',
        NOTICE_TONES[tone],
        className,
      )}
    >
      {Icon && <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * A number out of a total, with the segmented bar under it — "3 of 113
 * columns", "212 of 240 matched". The bar is what makes 3 and 113 read as a
 * sliver and a whole before the digits are.
 */
export function UploadFigure({
  value,
  total,
  unit,
  className,
}: {
  value: number;
  total: number;
  unit: string;
  className?: string;
}) {
  const share = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div className={className}>
      <p className="flex items-baseline gap-1.5">
        <span className="text-3xl leading-none font-semibold tracking-tight tabular-nums text-foreground">
          {value.toLocaleString()}
        </span>
        <span className="text-xs text-muted-foreground">
          of {total.toLocaleString()} {unit}
        </span>
      </p>
      <Progress
        value={share}
        className="mt-2.5 h-1.5"
        aria-label={`${value} of ${total} ${unit}`}
      />
    </div>
  );
}

/** An empty list, said as a sentence with a glyph over it rather than a bare grey line. */
export function UploadEmpty({
  icon: Icon,
  title,
  children,
  className,
}: {
  icon: AppIcon;
  title: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center gap-2 px-4 py-10 text-center sm:px-5', className)}>
      <span className="flex size-11 items-center justify-center border border-border bg-surface text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {children && <p className="max-w-sm text-sm text-pretty text-muted-foreground">{children}</p>}
    </div>
  );
}

export interface KindTab {
  key: string;
  href: string;
  label: string;
  icon?: AppIcon;
}

/**
 * A row of link tabs — "what are you uploading?" — with the one in use marked
 * by a gold underline. Links, not state: each is its own URL, so a menu can
 * lead straight to one and the back button works.
 */
export function KindTabs({
  items,
  current,
  label,
  className,
}: {
  items: KindTab[];
  current: string;
  label: string;
  className?: string;
}) {
  if (items.length < 2) return null;

  return (
    <nav aria-label={label} className={cn('overflow-x-auto scrollbar-thin', className)}>
      <ul className="flex min-w-max border-b border-border">
        {items.map((item) => {
          const active = item.key === current;
          const Icon = item.icon;
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  '-mb-px flex min-h-11 items-center gap-2 border-b-[3px] px-3.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
                  active
                    ? 'border-gold text-primary-strong'
                    : 'border-transparent text-muted-foreground hover:border-border hover:bg-surface/60 hover:text-foreground',
                )}
              >
                {Icon && (
                  <Icon
                    className={cn('size-4 shrink-0', active ? 'text-primary' : 'opacity-75')}
                    aria-hidden
                  />
                )}
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
