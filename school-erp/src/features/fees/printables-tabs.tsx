import { FileText, Receipt, ReceiptText, ScrollText, type AppIcon } from '@/components/icon-set';
import Link from 'next/link';

import { FEE_PRINTABLES, feePrintableHref } from '@/features/fees/printables';
import { cn } from '@/lib/utils';
import type { TemplateKind } from '@/types/database';

/**
 * The four tabs, as links.
 *
 * A server component on purpose. Each tab is its own query — its own designs,
 * its own class mapping, its own numbering run — so switching has to reach the
 * server whatever this is built out of. Links say that honestly, keep the
 * choice in the URL where a refresh after Save cannot lose it, and let a
 * bursar send somebody "the challan tab" rather than "Printables, third one".
 *
 * The count is on the tab rather than only inside it, because the question a
 * school actually arrives with is "have we designed our challan yet" — and the
 * old four-screen version answered that only by opening all four.
 *
 * Icons are imported from `@/components/icon-set` and not from `@/components/icons`:
 * this renders them itself rather than handing them to a client component, so
 * there is nothing to serialize and no boundary worth opening.
 */
const ICONS: Record<TemplateKind | string, AppIcon> = {
  receipt: ReceiptText,
  fee_challan: FileText,
  fee_paid_certificate: Receipt,
  fee_due_certificate: ScrollText,
};

export function FeePrintableTabs({
  active,
  counts,
}: {
  /** The slug of the open tab. */
  active: string;
  /** Template kind → how many designs this school has. */
  counts: Record<string, number>;
}) {
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <nav
        aria-label="Fee documents"
        className="flex min-w-max gap-1 border-b border-border"
      >
        {FEE_PRINTABLES.map((doc) => {
          const current = doc.slug === active;
          const Icon = ICONS[doc.kind] ?? FileText;
          const count = counts[doc.kind] ?? 0;

          return (
            <Link
              key={doc.slug}
              href={feePrintableHref(doc.slug)}
              aria-current={current ? 'page' : undefined}
              className={cn(
                'group flex-none rounded-t-md border-b-2 px-3 py-2.5 transition-colors sm:px-4',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                current
                  ? 'border-primary text-primary-strong'
                  : 'border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground',
              )}
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                <Icon className="size-4 shrink-0" aria-hidden />
                {doc.label}
                <span
                  className={cn(
                    'rounded-full px-1.5 py-px text-[0.7rem] font-semibold tabular-nums',
                    count === 0
                      ? 'bg-muted text-muted-foreground'
                      : current
                        ? 'bg-primary/10 text-primary-strong'
                        : 'bg-muted text-foreground',
                  )}
                >
                  {count}
                </span>
              </span>
              <span
                className={cn(
                  'mt-0.5 hidden pl-6 text-[0.7rem] sm:block',
                  current ? 'text-primary-strong/70' : 'text-muted-foreground',
                )}
              >
                {doc.hint}
              </span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
