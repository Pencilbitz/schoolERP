import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

import type { LedgerCrumb } from './ledger';
import { FeeHelp } from './fee-help';
import { FeePageHeader } from './fee-page-header';

/**
 * Which standing index a screen used to show — the setup sequence, or the
 * counter. Kept as a type so the pages that pass `nav` still compile; nothing
 * reads it now that the index is gone.
 */
export type LedgerNav = 'setup' | 'work';

/**
 * The frame every fee screen is hung on: page header, then the work.
 *
 * ── Why this is no longer a ledger ─────────────────────────────────────────
 * It used to render an ink masthead and a standing index of all nineteen fee
 * settings down the left, on the argument that money screens should not be
 * mistaken for the record lists the rest of the ERP is made of — the look was
 * the warning.
 *
 * Two things were wrong with it in practice. The index was a second copy of the
 * settings hub reprinted on fifty screens, so a bursar who had navigated to
 * "Fee Type" read the whole menu again before reaching the one field they came
 * to change; and the dark head made Fees the only module in the product whose
 * chrome had to be learned separately — a person who knows where the
 * breadcrumb, the title and the actions live on every other screen found them
 * somewhere else here.
 *
 * The warning is kept where it costs nothing: the breadcrumb says Fees, and the
 * figures that used to sit in the ink band now sit in the header's action slot,
 * which is where every other screen in this product keeps its counts.
 *
 * Every fee page still calls `LedgerScreen`, so the whole module moved in one
 * change rather than fifty. The name is now a misnomer and the props are the
 * ERP's; renaming it is a mechanical follow-up, not a redesign.
 *
 * A server component: it takes nodes, not handlers, so the pages that render it
 * stay server components and keep fetching in one place.
 */
export function LedgerScreen({
  title,
  description,
  crumbs,
  meta,
  /** Page buttons, above the work surface. */
  actions,
  help,
  helpIconOnly,
  /** Rendered full width between the header and the work — a lock banner. */
  banner,
  children,
  className,
}: {
  /**
   * Accepted and ignored. It was the word above the title in the ink band
   * ("Fees", "Printables"); the breadcrumb says the same thing one line up, and
   * printing both put the module's name on the screen twice.
   */
  eyebrow?: string;
  title: string;
  description?: string;
  crumbs?: LedgerCrumb[];
  meta?: ReactNode;
  actions?: ReactNode;
  help?: string[];
  helpIconOnly?: boolean;
  banner?: ReactNode;
  /** Accepted and ignored — it chose which standing index to show. */
  nav?: LedgerNav;
  children: ReactNode;
  className?: string;
}) {
  return (
    <>
      <FeePageHeader
        title={title}
        description={description}
        breadcrumbs={crumbs}
        help={help ? <FeeHelp title={title} notes={help} iconOnly={helpIconOnly} /> : undefined}
        actions={
          meta || actions ? (
            <div className="flex flex-wrap items-center gap-2">
              {meta}
              {actions}
            </div>
          ) : undefined
        }
      />

      {banner}

      <div className={cn('min-w-0', className ?? 'space-y-4 sm:space-y-5')}>{children}</div>
    </>
  );
}
