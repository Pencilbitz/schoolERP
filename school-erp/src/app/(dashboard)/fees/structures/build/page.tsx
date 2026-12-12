import { Wand2 } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { loadStructureBuilder } from '@/features/fees/builder-data';
import { StructureBuilder } from '@/features/fees/structure-builder';
import { LedgerScreen } from '@/features/fees/ui';
import { formatNumber } from '@/lib/format';

export const metadata: Metadata = { title: 'Build price lists' };

/**
 * The way a school actually sets its fees up.
 *
 * ── Why this screen had to exist ──────────────────────────────────────────
 * The drill-down prices one cell at a time: class, category, head, dialog, plan,
 * four instalments, four figures, save. That is the right tool for changing ONE
 * price in November and an impossible one for setting a school up in April —
 * seven classes by three categories by six heads is a hundred and twenty-six
 * passes through the same dialog, most of the effort spent dividing annual
 * figures by four on a calculator.
 *
 * A fee committee's decision is much shorter than that, and this screen is
 * shaped like the decision rather than like the database: these classes, on
 * this plan, these heads at these annual figures, and what each category pays
 * of them. It writes every cell that implies, states in advance what it will
 * write and what it will pass over, and never touches a price somebody has
 * already paid against.
 */
export default async function BuildStructuresPage() {
  const { classes, categories, heads, schedules, pairs, sessionName, canEdit } =
    await loadStructureBuilder();

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Build price lists"
      description={`Price many classes at once${sessionName ? ` for ${sessionName}` : ''}. Give each head its annual figure and this writes the instalments for every class and category you tick.`}
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fee structure', href: '/fees/structures' },
        { label: 'Build' },
      ]}
      actions={
        <Button asChild size="sm" variant="outline">
          <Link href="/fees/structures">Price one class instead</Link>
        </Button>
      }
      banner={
        !canEdit ? (
          <div className="mb-4 flex items-center gap-3 rounded-card border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">
            <Wand2 className="size-4 shrink-0" aria-hidden />
            <p>
              You can preview the price list. You need permission to edit fees before you can create it.
            </p>
          </div>
        ) : null
      }
      className="space-y-5"
    >
      <StructureBuilder
        classes={classes}
        categories={categories}
        heads={heads}
        schedules={schedules}
        pairs={pairs}
        canEdit={canEdit}
      />

      {/* A quiet footnote, not a banner: it matters only to somebody who has
          already read the counts above and wondered why one of their classes is
          missing from them. */}
      <p className="sr-only">
        {formatNumber(classes.length)} classes, {formatNumber(categories.length)} categories and{' '}
        {formatNumber(heads.length)} heads are available to this builder.
      </p>
    </LedgerScreen>
  );
}
