import type { Metadata } from 'next';

import type { SequenceUsage } from '@/features/fees/numbering-manager';
import { FeeNumberingWorkbench } from '@/features/fees/numbering-workbench';
import { LedgerMeta, LedgerScreen } from '@/features/fees/ui';
import { SERIES_CATALOGUE } from '@/features/numbering/catalogue';
import {
  loadNumberSeries,
  loadSessionToken,
  loadTargetOptions,
} from '@/features/numbering/queries';
import { can } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { NumberSeriesDocType } from '@/types/database';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';

export const metadata: Metadata = { title: 'Fee autonumbering' };

/**
 * Fee Autonumbering Sequence — every number a fee document carries.
 *
 * ── Why the list is derived and not written out ─────────────────────────────
 * `group === 'Fees'` is the whole rule. The catalogue has grown twice without
 * this screen noticing — the challan got its own book, then the two fee
 * certificates did — and a hand-kept list here would be a list that goes stale
 * silently, which is the exact failure the catalogue's own header warns about
 * for the group list it derives.
 *
 * ── The two grants ──────────────────────────────────────────────────────────
 * `number_series` is bound to `settings` (0089: one person sets every number in
 * one sitting), and `fee_number_sequences` to `fees` (0059). A fees-only user
 * would therefore read an EMPTY list of series rather than an error — five
 * documents that all look unconfigured — so the grant is asked here and the
 * screen says which half of itself it is showing.
 */
const FEE_DOC_TYPES: NumberSeriesDocType[] = SERIES_CATALOGUE.filter(
  (entry) => entry.group === 'Fees',
).map((entry) => entry.key);

export default async function FeeNumberingPage() {
  const session = await requirePage('fees');
  const supabase = await createClient();

  const canViewSeries = can(session, 'settings');

  const numberingYearId = (await getAcademicYear()).selected?.id ?? null;

  const [series, targetOptions, sessionToken, { data: sequences }, { data: templates }, { count }] =
    await Promise.all([
      canViewSeries ? loadNumberSeries(session.schoolId, FEE_DOC_TYPES) : [],
      canViewSeries ? loadTargetOptions(session.schoolId) : [],
      loadSessionToken(session.schoolId),
      inFeeYear(supabase.from('fee_number_sequences').select('*'), numberingYearId).order('name'),
      // Which designs draw from which series — the sentence under each row. A
      // design with no series is not listed against any: it follows the
      // default, which the screen says in its own words.
      supabase
        .from('document_templates')
        .select('name, sequence_id')
        .eq('kind', 'receipt')
        .not('sequence_id', 'is', null),
      supabase.from('fee_receipts').select('id', { count: 'exact', head: true }),
    ]);

  const bySequence = new Map<string, string[]>();
  for (const row of templates ?? []) {
    if (!row.sequence_id) continue;
    bySequence.set(row.sequence_id, [...(bySequence.get(row.sequence_id) ?? []), row.name]);
  }

  const usage: SequenceUsage[] = (sequences ?? []).map((sequence) => ({
    sequence,
    templates: bySequence.get(sequence.id) ?? [],
  }));

  // Every book the office keeps across every fee document — the figure that
  // says whether this school numbers one way or twelve.
  const books =
    series.reduce((total, entry) => total + entry.runs.length, 0) +
    usage.filter((entry) => !entry.sequence.archived_at).length;

  const nextReceipt = series
    .find((entry) => entry.definition.key === 'receipt')
    ?.runs.find((run) => run.name === null)?.preview;

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Fee Autonumbering Sequence"
      description="The number given to every fee document — receipts, challans, refund vouchers and the two fee certificates — and the design each number series is printed on."
      crumbs={[
        { label: 'Settings', href: '/settings' },
        { label: 'Fees', href: '/settings/fees' },
        { label: 'Autonumbering' },
      ]}
      meta={
        <LedgerMeta
          items={[
            { label: 'Documents', value: series.length || '—' },
            { label: 'Series', value: books },
            { label: 'Next receipt', value: nextReceipt ?? '—' },
            { label: 'Receipts raised', value: (count ?? 0).toLocaleString('en-IN') },
          ]}
        />
      }
    >
      <FeeNumberingWorkbench
        series={series}
        targetOptions={targetOptions}
        sessionToken={sessionToken}
        sequences={usage}
        canViewSeries={canViewSeries}
        canEditSeries={canViewSeries && (await canEditNow(session, 'settings'))}
        canEditSequences={await canEditNow(session, 'fees')}
      />
    </LedgerScreen>
  );
}
