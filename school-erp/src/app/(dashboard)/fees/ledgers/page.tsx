import { BarChart3, TriangleAlert } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { LedgerMeta, LedgerScreen, LedgerSheet } from '@/features/fees/ui';
import { inFeeYear } from '@/features/fees/year-scope';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import { getAcademicYear } from '@/lib/academic-year';
import type { FeeLedgerRow } from '@/types/database';

import { LedgerManager } from './ledger-manager';

export const metadata: Metadata = { title: 'Fee ledgers' };

const ALL = 'all';
const GROUPS = ['income', 'liability'] as const;

/**
 * The chart of accounts fee collection is reported under — migration 0187.
 *
 * A school's accountant does not read fee heads. Twelve heads collapse into
 * five ledgers, and the collapse is not one a report can guess: "Tuition Fee"
 * and "Re-admission Tuition" are two heads and one ledger, while "Caution
 * Money" is a head that is not income at all.
 *
 * ── What this screen was, and what was wrong with it ───────────────────────
 * A table in a box. Everything it knew that mattered was said as a sentence in
 * the box's subtitle — "6 fee heads are not mapped to a ledger yet" — which is
 * the single most important fact on the page and was rendered as grey prose
 * with nothing to click. The reader's next question is always "which six", and
 * answering it meant opening Fee types and checking twelve heads one at a time.
 *
 * So the unmapped heads are now named, and each name is a link to the field
 * that fixes it. The figures a school checks — how many ledgers, how the two
 * groups split, how many heads are still homeless — are in the header where
 * this product keeps its counts, and the list can be narrowed to one group,
 * because "show me the liabilities" is how an accountant reads a chart of
 * accounts.
 *
 * ── Why there is no money on this page ─────────────────────────────────────
 * "Reported under" invites a Collected column, and it would be a lie by
 * omission at this size: collection is a range question (this month, last term,
 * the year), and a single figure with no date range beside it will be read as
 * whichever range the reader had in mind. The ledger report already answers it
 * properly, so the page links there instead of half-answering it here.
 */
export default async function FeeLedgersPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string }>;
}) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const { group: groupParam } = await searchParams;

  const group: string =
    groupParam && (GROUPS as readonly string[]).includes(groupParam) ? groupParam : ALL;

  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const [{ data: ledgers }, { data: heads }] = await Promise.all([
    inFeeYear(supabase.from('fee_ledgers').select('*'), sessionId)
      .order('sort_order')
      .order('name'),
    // Live heads only, and their names now rather than just their ids. A retired
    // head still carries the ledger it was reported under — that is the record —
    // but counting it here would tell a bursar a ledger is in use when nothing
    // is being charged into it.
    inFeeYear(
      supabase.from('fee_types').select('id, name, ledger_id').is('archived_at', null),
      sessionId,
    ).order('name'),
  ]);

  const rows = (ledgers ?? []) as FeeLedgerRow[];

  /**
   * Which heads land in each ledger, by name.
   *
   * The count alone answered "is anything pointed at this" and nothing else,
   * and the question an accountant actually has in front of a chart of accounts
   * is whether the right things are pointed at it — "Tuition Income should hold
   * tuition and re-admission, not transport". Three names and a remainder is
   * enough to see that at a glance.
   */
  const headsByLedger: Record<string, string[]> = {};
  const unmapped: { id: string; name: string }[] = [];

  for (const head of heads ?? []) {
    if (!head.ledger_id) {
      unmapped.push({ id: head.id, name: head.name });
      continue;
    }
    (headsByLedger[head.ledger_id] ??= []).push(head.name);
  }

  const live = rows.filter((row) => !row.archived_at);
  const income = live.filter((row) => row.ledger_group === 'income').length;
  const liability = live.filter((row) => row.ledger_group === 'liability').length;

  // Retired ledgers stay in the list whatever the filter says — they are still
  // pointed at by heads that were reported under them, and hiding one behind a
  // group chip would make a mapping impossible to explain later.
  const shown = group === ALL ? rows : rows.filter((row) => row.ledger_group === group);

  const canEdit = await canEditNow(session, 'fees');

  function chip(href: string, label: string, on: boolean) {
    return (
      <Link
        key={label}
        href={href}
        aria-current={on ? 'true' : undefined}
        className={cn(
          'rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          on
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
      >
        {label}
      </Link>
    );
  }

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Fee ledgers"
      description="See the accounts used in fee reports. One account can include several types of fees."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Fee ledgers' }]}
      meta={
        rows.length > 0 && (
          <LedgerMeta
            items={[
              { label: 'Ledgers', value: formatNumber(live.length) },
              { label: 'Income', value: formatNumber(income) },
              { label: 'Held', value: formatNumber(liability) },
              {
                label: 'Unmapped heads',
                value: formatNumber(unmapped.length),
                tone: unmapped.length > 0 ? 'warning' : 'default',
              },
            ]}
          />
        )
      }
      actions={
        <Button asChild size="sm" variant="outline">
          {/* The report that IS this button's label. It used to point at
              /fees/reports, which was the collection dashboard and carried a
              "By ledger" table; that address is now the report catalogue, so
              the link would have landed a reader on a wall of cards. */}
          <Link href="/fees/reports/ledger-wise-collection">
            <BarChart3 className="size-4" aria-hidden />
            Collection by ledger
          </Link>
        </Button>
      }
      banner={
        /**
         * The one thing this screen knows that costs a school money, said where
         * it can be acted on.
         *
         * The ledger is chosen on the HEAD, not here, so each name links to its
         * own editor rather than to the fee-types list — the fix is one field
         * on one form, and making the reader find it again is the difference
         * between a warning and a chore.
         */
        unmapped.length > 0 ? (
          <div className="mb-4 flex flex-wrap items-start gap-3 rounded-lg border border-warning/50 bg-warning-subtle px-4 py-3 text-sm text-warning-strong">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p className="min-w-0 flex-1">
              <strong className="font-semibold">
                {unmapped.length === 1
                  ? 'One live fee head is not mapped to a ledger'
                  : `${formatNumber(unmapped.length)} live fee heads are not mapped to a ledger`}
              </strong>{' '}
              — collection under {unmapped.length === 1 ? 'it' : 'them'} is reported as “Not
              mapped” rather than dropped, so the reports still reconcile.{' '}
              {unmapped.map((head, index) => (
                <span key={head.id}>
                  {index > 0 && ', '}
                  <Link href={`/fees/types/${head.id}`} className="underline">
                    {head.name}
                  </Link>
                </span>
              ))}
            </p>
          </div>
        ) : null
      }
    >
      {/* Offered only once there is something to narrow. Two chips over an empty
          table is a control that can only disappoint. */}
      {rows.length > 0 && (
        <nav aria-label="Filter by group" className="flex flex-wrap gap-1.5">
          {chip('/fees/ledgers', `All (${rows.length})`, group === ALL)}
          {chip('/fees/ledgers?group=income', `Income (${income})`, group === 'income')}
          {chip('/fees/ledgers?group=liability', `Held (${liability})`, group === 'liability')}
        </nav>
      )}

      <LedgerSheet
        caption={
          group === 'income'
            ? 'Income ledgers'
            : group === 'liability'
              ? 'Money the school holds'
              : 'Ledgers'
        }
        note={
          group === 'liability'
            ? 'A deposit returned when a student leaves was never earned. These are totalled apart from income, which is what stops a caution-money balance being read as a good year.'
            : group === 'income'
              ? 'What the school earned. Every fee head that is not a deposit should land in one of these.'
              : 'Add the accounts your school uses. Open each fee type and choose the account it belongs to.'
        }
      >
        <LedgerManager
          ledgers={shown}
          headsByLedger={headsByLedger}
          canEdit={canEdit}
        />
      </LedgerSheet>
    </LedgerScreen>
  );
}
