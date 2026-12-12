import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { canEdit, canPrint } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ADMISSION_STAGES, stageIndex } from '@/features/admission/constants';
import { getEnquiryFormOptions, getEnquiryWorkspace } from '@/features/admission/queries';
import { NO_SEAT_OPTIONS, loadSeatOptions } from '@/features/admission/seat-data';
import { EnquiryWorkspace } from '@/features/admission/workspace/enquiry-workspace';
import { enquiryTabFrom } from '@/features/admission/workspace/tabs';
import { PrintDialog } from '@/features/admission/workspace/print-dialog';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const supabase = await createClient();
  const { data } = await supabase
    .from('admission_enquiries')
    .select('student_name')
    .eq('id', id)
    .maybeSingle();

  return { title: data?.student_name ?? 'Enquiry' };
}

export default async function EnquiryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; confirm?: string }>;
}) {
  const { id } = await params;
  const { tab, confirm } = await searchParams;
  const session = await requirePage('admissions');

  const data = await getEnquiryWorkspace(id);
  if (!data) notFound();

  /*
   * The form's reference data and the seat's, together.
   *
   * Both depend on the record and on nothing else, so they go out in one wave.
   * Run one after the other they cost two round trips to Mumbai on every open
   * of every admission record, which is the staircase this codebase has spent
   * two migrations flattening everywhere else.
   */
  const [options, seat] = await Promise.all([
    // The stage decides which custom fields the form asks for: enquiry-only
    // until this becomes an application, both from then on.
    getEnquiryFormOptions(data.enquiry.academic_session_id, data.enquiry.status),
    // Only from Evaluation, which is the first step that draws the panel. An
    // enquiry taken on the telephone this morning would otherwise pay eight
    // reads — price lists, head maps, stops, the pricing blob — to build a
    // block that is not rendered on its page at all.
    stageIndex(data.enquiry.status) >= stageIndex('evaluation')
      ? loadSeatOptions(data.enquiry)
      : Promise.resolve(NO_SEAT_OPTIONS),
  ]);
  const ctx = { role: session.role, permissions: session.permissions };

  // Forms this record may be printed from. Filtered by stage here as well as in
  // the action — the action is the gate, this is so the menu does not offer
  // something that will be refused.
  const supabase = await createClient();
  /*
   * The ADMISSION forms that apply at this record's step.
   *
   * `kind` is now asked for explicitly. The stage filter alone happened to
   * exclude the other eleven kinds — a fee receipt carries no stage, so
   * `in ('both', …)` dropped it — which made the correct result an accident
   * of a column being null. The list page had the same read WITHOUT the
   * stage filter and did offer report cards as admission forms.
   */
  const [{ data: templates }, { data: settings }] = await Promise.all([
    supabase
      .from('document_templates')
      .select('id, name, kind, stage, page_size')
      .eq('kind', 'admission')
      .eq('is_active', true)
      /*
       * Every admission form, whatever step this record is on.
       *
       * It used to be filtered to `['both', <this record's step>]`, on the
       * reasoning that an application form printed against an enquiry comes
       * out half blank. True, and not the office's experience of it: a
       * registrar hands a walk-in the application form to take home, prints an
       * enquiry slip for a file long after the child has been admitted, and
       * re-issues last month's form when a parent loses theirs. The filter
       * answered every one of those with a menu that did not list the form.
       *
       * What is blank is still named — the render warns by token, and a record
       * missing a field the design cannot go out without still stops at "not
       * ready" with the fields listed. The step is a LABEL on the menu item
       * now, not a gate; the clerk decides which paper they want.
       *
       * `kind` stays filtered. That one is not a preference: merging an
       * applicant onto a report card produces a document about nobody.
       */
      .order('name'),
    // The stages this school runs. Beside the templates rather than after them:
    // the rail cannot be drawn without it and neither read depends on the other.
    supabase
      .from('admission_settings')
      .select('skipped_stages')
      .eq('school_id', session.schoolId)
      .maybeSingle(),
  ]);

  // Derived from the pipeline order rather than from the stored list, exactly as
  // the desk does it, so the order is the pipeline's and the omissions are the
  // school's — and the two screens can never draw different pipelines.
  const activeStages = ADMISSION_STAGES.filter(
    (stage) => !(settings?.skipped_stages ?? []).includes(stage),
  );

  return (
    <>
      <PageHeader
        title={data.enquiry.student_name}
        description={[
          data.enquiry.class_applied ? `Applying for ${data.enquiry.class_applied}` : null,
          data.enquiry.parent_name,
          data.enquiry.phone,
        ]
          .filter(Boolean)
          .join(' · ')}
        breadcrumbs={[
          { label: 'Admission Desk', href: '/admission' },
          { label: data.enquiry.student_name },
        ]}
        actions={
          <div className="flex items-center gap-2">
            {canPrint(ctx, 'admissions') && (
              <PrintDialog
                enquiryId={data.enquiry.id}
                templates={templates ?? []}
                receipts={data.receipts}
                // A form answers to `admissions`, a receipt to `admission_fees`
                // — two desks, and the print action enforces its own. Asked
                // here so the menu does not list something that will be
                // refused the moment it is chosen.
                canPrintReceipts={canPrint(ctx, 'admission_fees')}
                studentName={data.enquiry.student_name}
              />
            )}
            {data.enquiry.student_id ? (
              <Button asChild variant="outline">
                <Link href={`/students/${data.enquiry.student_id}`}>Open student record</Link>
              </Button>
            ) : null}
          </div>
        }
      />

      <EnquiryWorkspace
        data={data}
        options={options}
        seat={seat}
        // Which tab to open on — see `enquiryTabFrom` for what an unknown one does.
        initialTab={enquiryTabFrom(tab)}
        // `?confirm=1` from the admission list's row menu. Only honoured where
        // the record could actually be confirmed, so a stale link does not open
        // a dialog whose only possible outcome is the RPC refusing it.
        openConfirm={
          confirm === '1' &&
          data.enquiry.status === 'confirmation' &&
          !data.enquiry.student_id &&
          data.enquiry.outcome !== 'rejected'
        }
        activeStages={activeStages}
        canEdit={await canEditNow(session, 'admissions')}
        canCollectFees={await canEditNow(session, 'admission_fees')}
        // The composer belongs to the communication module and enforces its
        // own permission on arrival; asked here so the Messages tab does not
        // offer a button that redirects straight back. Not year-locked: a
        // record in a closed year can still be written to.
        canCompose={canEdit(ctx, 'communication')}
      />
    </>
  );
}
