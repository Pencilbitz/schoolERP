import type { Metadata } from 'next';
import Link from 'next/link';
import { Info } from '@/components/icon-set';

import { PageHeader } from '@/components/shared/page-header';
import { loadTaxSettings } from '@/features/fees/collection-rules-data';
import { describeRate, type HeadTaxMode } from '@/features/fees/tax-policy';
import { TaxSettingsForm, type TaxHead } from '@/features/fees/tax-settings';
import { inFeeYear } from '@/features/fees/year-scope';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getAcademicYear } from '@/lib/academic-year';

export const metadata: Metadata = { title: 'Fee tax' };

/**
 * Settings → Fees → Tax.
 *
 * ── Why this is its own screen and not a fifth tab on Fee Collection ───────
 * Because it is not a decision about the counter. The Collection screen answers
 * "how does this school take money"; this one answers "what does the school
 * charge on top of a fee, and on which heads" — a question asked by whoever
 * files the return, usually once a year, and never at the same sitting as
 * "which payment modes do we offer".
 *
 * It also has a reader the counter screens do not: an auditor. A screen that
 * states the rate, the basis, the registration number and every head that
 * escapes the rule is a page that can be printed and handed over. Buried as a
 * tab it would be neither findable nor citable.
 *
 * ── Why the heads are read here ───────────────────────────────────────────
 * The rule is set on this screen and the exceptions are set on the heads, which
 * means the rate shown here is not by itself a statement of what the school
 * charges. The overrides are loaded so the form can say so — see the note on
 * `TaxSettingsForm`.
 */
export default async function FeeTaxSettingsPage() {
  const session = await requirePage('fees');
  const supabase = await createClient();

  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const [tax, { data: heads }] = await Promise.all([
    loadTaxSettings(session.schoolId),
    /*
     * Live heads only. A retired head charges nobody, and listing one as
     * "exempt" on a tax screen invites somebody to reason about a row that
     * cannot appear on a bill.
     */
    inFeeYear(
      supabase.from('fee_types').select('id, name, tax_mode, tax_percent').is('archived_at', null),
      sessionId,
    )
      .order('sort_order')
      .order('name'),
  ]);

  /*
   * Every live head, not only the exceptions. The sample bill on this screen is
   * printed from the school's OWN heads — a preview built from invented names
   * demonstrates the arithmetic but not the configuration, and it is the
   * configuration a reader came here to check.
   */
  const rows: TaxHead[] = (heads ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    mode: (row.tax_mode ?? 'default') as HeadTaxMode,
    percent: row.tax_percent === null ? null : Number(row.tax_percent),
  }));

  const overrides = rows.filter((row) => row.mode !== 'default');

  const canEdit = await canEditNow(session, 'fees');

  return (
    <>
      <PageHeader
        title="Fee tax"
        description="What this school charges on top of a fee, on which heads, and how it prints."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Fees', href: '/settings/fees' },
          { label: 'Tax' },
        ]}
        badge={
          <span
            className={
              tax.enabled
                ? 'inline-flex items-center gap-1.5 rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-medium text-primary-subtle-foreground'
                : 'inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground'
            }
          >
            {tax.enabled ? (describeRate(tax, tax.percent) || `${tax.label} on`) : 'No tax charged'}
          </span>
        }
        actions={
          <p className="text-xs text-muted-foreground tabular-nums">
            {overrides.length} of {rows.length} head{rows.length === 1 ? '' : 's'} answer for
            themselves
          </p>
        }
      />

      <div className="space-y-4">
        <TaxSettingsForm settings={tax} heads={rows} canEdit={canEdit} />

        {/*
          The other half of the arithmetic, and it is not on this screen. A
          concession comes off before tax and a late fee is charged after it —
          both decided elsewhere — and somebody configuring tax will want to
          know that before they reconcile a figure by hand.
        */}
        <p className="flex items-start gap-2 rounded-lg border border-info/45 bg-info-subtle/45 p-3 text-sm text-info-strong">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <strong>Where tax sits in the arithmetic.</strong> A concession comes off first, and tax
            is charged on what is left — a head discounted from ₹1,000 to ₹800 is taxed on ₹800. A
            late fee is worked out afterwards, on what is still open including the tax, and is
            itself taxed only if the switch above says so.{' '}
            <Link href="/fees/fines" className="font-medium underline underline-offset-2">
              Late fees &amp; fines
            </Link>
            .
          </span>
        </p>
      </div>
    </>
  );
}
