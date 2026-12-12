import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { CertificateStartButton } from '@/features/fees/certificate-start-button';
import { ChallanStartButton } from '@/features/fees/challan-start-button';
import { isCertificateKind } from '@/features/fees/certificate-kinds';
import { isReversalKind } from '@/features/fees/reversal-starters';
import { ReversalStartButton } from '@/features/fees/reversal-start-button';
import { FEE_PRINTABLES, feePrintableFor } from '@/features/fees/printables';
import { FeePrintableTabs } from '@/features/fees/printables-tabs';
import { getTemplates } from '@/features/templates/queries';
import { TemplatesManager } from '@/features/templates/templates-manager';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';

export const metadata: Metadata = { title: 'Fee documents' };

/**
 * Every document the fee counter prints, on one screen.
 *
 * ── What this replaced ─────────────────────────────────────────────────────
 * Four settings screens — receipt templates, challan, paid certificate, due
 * certificate — each a page header and one `TemplatesManager`, differing only
 * in which `kind` they passed. Four routes, four titles, four breadcrumbs and
 * four places for a school to look before finding the one it wanted. They are
 * now four tabs; the old URLs redirect here, and the designers they linked to
 * are untouched.
 *
 * ── Why only the open tab is fetched ───────────────────────────────────────
 * `getTemplates` is four round trips of its own — designs, classes, the class
 * mapping, and a numbering preview PER design — so fetching all four galleries
 * to render one would be most of a second spent on three nobody asked for. The
 * tabs are links (see `FeePrintableTabs`), so the server renders exactly the
 * one that is open.
 *
 * The counts on the tabs are the exception, and they are one query for all
 * four: `kind` alone, no joins, no previews. That is what makes a tab able to
 * say "you have not designed a challan" without opening it.
 */
export default async function FeePrintablesPage({
  searchParams,
}: {
  searchParams: Promise<{ doc?: string }>;
}) {
  const { doc } = await searchParams;
  const active = feePrintableFor(doc);

  const session = await requirePage('fees');
  const supabase = await createClient();

  const [
    { templates, classes, mappedClasses, heads, mappedHeads, issuedBy, numbering, library, schoolName },
    { data: designed },
    canEdit,
  ] = await Promise.all([
    getTemplates(active.kind),
    supabase
      .from('document_templates')
      .select('kind')
      .in(
        'kind',
        FEE_PRINTABLES.map((entry) => entry.kind),
      ),
    canEditNow(session, 'fees'),
  ]);

  const counts: Record<string, number> = {};
  for (const row of designed ?? []) counts[row.kind] = (counts[row.kind] ?? 0) + 1;

  /**
   * The three extras the receipt tab alone needs.
   *
   * Read only when that tab is open. A challan gallery has no "Modify Receipt
   * No" behind its ⋮ menu, so asking for the receipt counter, the receipt count
   * and the fee number sequences while looking at one would be three queries
   * answering a dialog that cannot be opened.
   */
  const numberingYearId = (await getAcademicYear()).selected?.id ?? null;

  const receiptNumbering =
    active.kind === 'receipt'
      ? await (async () => {
          const [{ data: preview }, { count }, { data: sequences }] = await Promise.all([
            supabase.rpc('preview_series_no', {
              p_school_id: session.schoolId,
              p_doc_type: 'receipt',
            }),
            supabase.from('fee_receipts').select('id', { count: 'exact', head: true }),
            inFeeYear(
              supabase.from('fee_number_sequences').select('*'),
              numberingYearId,
            ).order('name'),
          ]);

          return {
            // The database answers with its own built-in shape for a school
            // that has never configured numbering, so this is what the next
            // receipt will carry rather than a guess assembled here.
            numbering: { preview: (preview as string | null) ?? '' },
            issued: count ?? 0,
            sequences: sequences ?? [],
          };
        })()
      : null;

  return (
    <>
      <PageHeader
        title={active.title}
        description={active.description}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Fees', href: '/settings/fees' },
          { label: 'Documents' },
        ]}
      />

      <FeePrintableTabs active={active.slug} counts={counts} />

      <div className="mt-4">
        <TemplatesManager
          key={active.kind}
          library={library}
          schoolName={schoolName}
          kind={active.kind}
          templates={templates}
          classes={classes}
          mappedClasses={mappedClasses}
          heads={heads}
          mappedHeads={mappedHeads}
          issuedBy={issuedBy}
          numbering={numbering}
          canEdit={canEdit}
          receiptNumbering={receiptNumbering}
          /*
           * A challan, a certificate, a cancellation note and a refund voucher
           * each start from a design written into the source, one click and no
           * dialog; a receipt starts from the wizard, which is what
           * `TemplatesManager` falls back to when no slot is passed. Hence the
           * ternary rather than a slot for all of them.
           *
           * The `key` is not decoration. An element built in a server component
           * and handed to a client one as a prop crosses the RSC boundary as
           * data, and React's dev-only "this child has been checked" marker
           * (`_store.validated`) does not survive the trip — so when
           * `TemplatesManager` renders the slot among the other buttons in its
           * action row, React re-validates it as an unkeyed child and logs
           * "Each child in a list should have a unique key prop" on every load
           * of a gallery with no designs yet. A stable key is what it is asking
           * for, and it costs nothing.
           */
          createSlot={
            active.kind === 'fee_challan' ? (
              <ChallanStartButton key="challan-start" />
            ) : isReversalKind(active.kind) ? (
              <ReversalStartButton key="reversal-start" kind={active.kind} />
            ) : isCertificateKind(active.kind) ? (
              <CertificateStartButton key="certificate-start" kind={active.kind} />
            ) : undefined
          }
        />
      </div>
    </>
  );
}
