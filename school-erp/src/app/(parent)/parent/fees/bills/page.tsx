import type { Metadata } from 'next';

import { Archive, FileText } from '@/components/icons';
import {
  Chip,
  CLOSED_WORDS,
  ForWhat,
  dueWords,
  headSummary,
} from '@/features/fees/parent-fee-chrome';
import { loadMyChildsBills } from '@/features/fees/parent-fee-sections';
import { PanelEmpty, PanelList, PanelRow, PortalPanel } from '@/features/parents/portal-panel';
import { PreviewNotice } from '@/features/parents/portal-states';
import { PageHeader } from '@/components/shared/page-header';
import { requireParentPage } from '@/lib/auth/parent-session';
import { schoolToday } from '@/lib/school-time';
import { formatDate, formatRupees } from '@/lib/format';

export const metadata: Metadata = { title: 'Fee bills' };

/**
 * The bills the office has sent, open ones first and finished ones below.
 *
 * ── Why finished bills are kept ────────────────────────────────────────────
 * A closed bill is three different endings wearing one word, and the
 * difference matters to a family holding the paper. "Replaced by a new bill"
 * is the one that earns the whole panel: a parent with a superseded challan in
 * the drawer, who cannot see here that the school reissued it, pays the
 * retired one. Cancelled and paid are quieter but are the same kind of fact —
 * the slip in your hand is no longer the slip the school is working from.
 *
 * ── Why this is bills and not payments ─────────────────────────────────────
 * A bill is a DEMAND somebody chose to raise; a receipt is money the office
 * acknowledges. They are two registers and the portal keeps them on two pages,
 * because inventing a single balance across them is how a family ends up being
 * shown a figure the school cannot reproduce. "Payments and receipts" is the
 * other page and it says so in its own words.
 */
export default async function ParentFeeBillsPage() {
  const session = await requireParentPage('parent_fees');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader
          title="Fee bills"
          description="Find bills from your school office."
        />
        <PreviewNotice what="fee bills" />
      </>
    );
  }

  const { open, closed } = await loadMyChildsBills(child.id);
  const today = schoolToday();

  return (
    <>
      <PageHeader title="Fee bills" description="Find bills from your school office." />

      {/* Two columns only when BOTH lists have something in them. A single
          list in a half-width column on a desktop is a column of whitespace
          beside a column of content. */}
      <div
        className={
          open.length > 0 && closed.length > 0
            ? 'grid gap-4 lg:grid-cols-2 lg:items-start [&>*]:min-w-0'
            : 'grid gap-4 [&>*]:min-w-0'
        }
      >
        <PortalPanel
          tone="amber"
          icon={FileText}
          title="Bills to pay"
          hint="Bills the school is still waiting on."
        >
          {open.length === 0 ? (
            <PanelEmpty>
              {/* Never "nothing to pay" — an unbilled fee is still a fee. The
                  breakdown page is where the year's real total lives. */}
              There are no open bills here. To see if you still have fees to pay, open “What your fees are for”.
            </PanelEmpty>
          ) : (
            <PanelList>
              {open.map((row) => {
                const due = dueWords(row.valid_till, today);
                const heads = headSummary(row.lines.map((line) => line.head));
                return (
                  <PanelRow
                    key={row.id}
                    label={heads ?? 'School fees'}
                    hint={[
                      row.challan_no ? `Challan ${row.challan_no}` : null,
                      row.valid_till ? `Last date ${formatDate(row.valid_till)}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    value={
                      <span className="text-sm font-semibold tabular-nums">
                        {formatRupees(row.amount)}
                      </span>
                    }
                    badge={<Chip tone={due.tone}>{due.text}</Chip>}
                  >
                    <div className="mt-2">
                      <ForWhat
                        title="This bill is for"
                        lines={row.lines.map((line) => ({
                          head: line.head,
                          /* `installment` on a challan line is the period the
                             demand is for — "Quarter 2", "Term 1". It is what
                             `note` is for on a receipt row too, so the two
                             itemised boxes read the same way. */
                          note: line.installment || null,
                          amount: line.amount,
                        }))}
                      />
                    </div>
                  </PanelRow>
                );
              })}
            </PanelList>
          )}
        </PortalPanel>

        {closed.length > 0 && (
          <PortalPanel
            tone="slate"
            icon={Archive}
            title="Bills that are finished"
            hint="Paid, cancelled, or replaced by a newer bill."
          >
            <PanelList>
              {closed.map((row) => {
                const said = CLOSED_WORDS[row.status] ?? { text: row.status, tone: 'calm' as const };
                const heads = headSummary(row.lines.map((line) => line.head));
                return (
                  <PanelRow
                    key={row.id}
                    label={heads ?? 'School fees'}
                    hint={[
                      row.challan_no ? `Challan ${row.challan_no}` : null,
                      `Sent ${formatDate(row.created_at)}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    value={
                      <span className="text-sm font-semibold tabular-nums text-muted-foreground">
                        {formatRupees(row.amount)}
                      </span>
                    }
                    badge={<Chip tone={said.tone}>{said.text}</Chip>}
                  />
                );
              })}
            </PanelList>
          </PortalPanel>
        )}
      </div>
    </>
  );
}
