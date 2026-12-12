import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { CounselingCaseDetailView } from '@/features/discipline/counseling-case-detail';
import { queryCounselingCase } from '@/features/discipline/counseling-queries';
import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Counselling Case - Discipline' };

/**
 * One counselling case: the sessions recorded under it and the follow-ups.
 *
 * Gated on `discipline_counseling` and not on `discipline`, which is the whole
 * reason this address exists — see the comment on the list page, and 0176 §6.
 *
 * The heading is "Counselling case" and the case number is the last breadcrumb,
 * which is the incident review page's shape with one thing moved: that page
 * titles itself `Incident <no>`. The child's name is in neither, and that is the
 * difference. An incident is an event the school owns; a counselling case is
 * about one named person, and a title is the string that ends up in the browser
 * tab, in a bookmark and in the window list of a machine somebody walked away
 * from. `CNS0003` says nothing to a passer-by; a name would.
 */
export default async function CounselingCasePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePage('discipline_counseling');
  const { id } = await params;

  const supabase = await createClient();
  const detail = await queryCounselingCase(supabase, session.schoolId, id);

  /*
   * `notFound()` covers two different things on purpose: a case id that does not
   * exist, and one that exists in another tenant. The loader filters on
   * `school_id` as well as the id, so a cross-tenant uuid comes back null here
   * — and 404 is the right answer to both, because "that case is not yours"
   * confirms the case exists.
   */
  if (!detail) notFound();

  return (
    <div className="mx-auto w-full max-w-5xl">
      <PageHeader
        title="Counselling case"
        description="Confidential. Sessions, observations and the follow-ups planned against them."
        /*
         * Discipline is a link only with that grant — counselling is a sibling
         * resource, not a child (0176 §6), so a counsellor holding only this
         * row would have clicked the crumb into `?denied=discipline`.
         * Counselling itself is always a link: reaching this page proves the
         * grant.
         */
        breadcrumbs={[
          canView(session, 'discipline')
            ? { label: 'Discipline', href: '/discipline' }
            : { label: 'Discipline' },
          { label: 'Counselling', href: '/discipline/counseling' },
          { label: detail.case.case_no },
        ]}
      />
      <div className="mt-6">
        <CounselingCaseDetailView
          detail={detail}
          canSeeIncident={canView(session, 'discipline')}
        />
      </div>
    </div>
  );
}

export const dynamic = 'force-dynamic';
