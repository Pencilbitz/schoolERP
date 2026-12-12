import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { ReceiptTemplateWizard } from '@/features/fees/receipt-template-wizard';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Add receipt template' };

export default async function AddReceiptTemplatePage() {
  const session = await requirePage('fees', 'edit');
  const supabase = await createClient();
  const year = await getAcademicYear();

  // The classes of the year being worked in, not every class the school has
  // ever had. Mapping a template to a class from three sessions ago is a row
  // nothing will ever read.
  const { data: classData } = year.selected
    ? await supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', year.selected.id)
        .order('sort_order')
        .order('name')
    : { data: null };

  /*
    The fee heads the design may be issued for — 0132's second axis.

    Scoped to the year being worked in and to the unarchived heads, by the same
    `inFeeYear` the gallery's loader uses: a head belongs to a session, and
    offering last year's list would map a book to a head nothing this year
    reads. Ordered the school's way rather than alphabetically, so the list
    reads as the fee card does.
  */
  const { data: headData } = await inFeeYear(
    supabase.from('fee_types').select('id, name').is('archived_at', null),
    year.selected?.id ?? null,
  )
    .order('sort_order')
    .order('name');

  /*
    Whether the school already has a receipt design.

    The first one is the school-wide book and is entitled to claim nothing; once
    there is another, a design that claims nothing leaves which book a receipt
    comes out of to a ranking nobody chose. Counted rather than listed — the
    wizard only needs to know whether this is the first.
  */
  const { count: existingDesigns } = await supabase
    .from('document_templates')
    .select('id', { count: 'exact', head: true })
    .eq('kind', 'receipt')
    .eq('is_active', true);

  // Asked of the database rather than assembled from a prefix and a counter:
  // since 0089 a school's format may carry {session}, and the wizard's third
  // step promises the number this template will actually produce.
  const { data: preview } = await supabase.rpc('preview_series_no', {
    p_school_id: session.schoolId,
    p_doc_type: 'receipt',
  });

  const nextNumber = (preview as string | null) ?? '';

  return (
    <>
      <PageHeader
        title="Add Template"
        description="Pick a design, decide when it is used, and confirm how it is numbered."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Receipt templates', href: '/settings/fee-receipt-templates' },
          { label: 'Add' },
        ]}
      />

      <ReceiptTemplateWizard
        classes={(classData ?? []) as { id: string; name: string }[]}
        heads={(headData ?? []) as { id: string; name: string }[]}
        existingDesigns={existingDesigns ?? 0}
        numbering={{ preview: nextNumber }}
      />
    </>
  );
}
