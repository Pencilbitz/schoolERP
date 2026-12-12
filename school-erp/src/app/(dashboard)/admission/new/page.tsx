import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { canEdit } from '@/lib/auth/permissions';
import { requireWritablePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { EnquiryForm } from '@/features/admission/enquiry-form';
import { getEnquiryFormOptions } from '@/features/admission/queries';
import {
  ADMISSION_ENTRY_WORDS,
  ADMISSION_STAGE_LABELS,
  entryStagesFor,
} from '@/features/admission/constants';
import { QuickAddLauncher } from './quick-add-launcher';

export const metadata: Metadata = { title: 'New admission record' };

const CRUMBS = [{ label: 'Admission Desk', href: '/admission' }, { label: 'New record' }];

export default async function NewEnquiryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { session, year, yearClosed } = await requireWritablePage('admissions');

  if (yearClosed) {
    return (
      <>
        <PageHeader title="New admission enquiry" breadcrumbs={CRUMBS} />
        <EmptyState
          title={`${year?.selected?.name ?? 'This year'} has closed`}
          description="Choose the current school year in the side menu to add an enquiry. Go back to see this year’s enquiries."
          action={
            <Button asChild variant="outline">
              <Link href="/admission">Back to the pipeline</Link>
            </Button>
          }
        />
      </>
    );
  }

  const supabase = await createClient();
  const { data: settings } = await supabase
    .from('admission_settings')
    .select('entry_stages, skipped_stages, direct_entry_enabled')
    .eq('school_id', session.schoolId)
    .maybeSingle();

  // The stage asked for, only if this school starts records there. A link that
  // has gone stale — a stage switched off since somebody bookmarked it — lands
  // on the enquiry rather than on an error: the record they came to type in is
  // still wanted, one stage earlier.
  const entryStages = entryStagesFor(settings);
  const requested = (await searchParams).stage;
  const asked = Array.isArray(requested) ? requested[0] : requested;
  const stage = entryStages.find((entry) => entry === asked) ?? 'enquiry';
  const words = ADMISSION_ENTRY_WORDS[stage];

  const options = await getEnquiryFormOptions(null, stage);

  return (
    <>
      <PageHeader
        title={words.title}
        description={words.description}
        breadcrumbs={[
          { label: 'Admission Desk', href: '/admission' },
          { label: `New ${ADMISSION_STAGE_LABELS[stage].toLowerCase()}` },
        ]}
        /* The way out of the long form for somebody who only has a telephone
           call's worth of time. See `QuickAddLauncher`. */
        actions={
          <QuickAddLauncher
            entryStage={stage}
            canConfigure={canEdit(
              { role: session.role, permissions: session.permissions },
              'admissions',
            )}
          />
        }
      />
      <EnquiryForm
        enquiry={null}
        stage={stage}
        submitLabel={words.action}
        options={options}
        customFields={options.customFields}
        layout={options.layout}
        canEdit
      />
    </>
  );
}
