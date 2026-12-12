import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { EnquiryDetail } from '@/features/front-office/enquiry-detail';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Enquiry Detail - Front Office' };

export default async function EnquiryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('front_office');
  const supabase = await createClient();

  const { data: enquiry } = await supabase
    .from('front_office_enquiries')
    .select('*')
    .eq('id', id)
    .eq('school_id', session.schoolId)
    .single();

  if (!enquiry) notFound();

  const [{ data: staffProfiles }, { data: assignedProfile }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name')
      .eq('school_id', session.schoolId)
      .eq('is_active', true)
      .in('role', ['admin', 'staff', 'teacher'])
      .order('full_name'),
    enquiry.assigned_to
      ? supabase.from('profiles').select('full_name').eq('id', enquiry.assigned_to).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const canEditEnquiries = canEdit({ role: session.role, permissions: session.permissions }, 'front_office');

  return (
    <div className="max-w-4xl mx-auto w-full">
      <PageHeader
        title={`Enquiry ${enquiry.enquiry_no}`}
        description="See the details, assign it to someone else, change its status or record a parcel pickup."
        breadcrumbs={[
          { label: 'Front Desk', href: '/front-office' },
          { label: 'Enquiries', href: '/front-office/enquiries' },
          { label: enquiry.enquiry_no },
        ]}
      />
      <div className="mt-6">
        <EnquiryDetail
          enquiry={enquiry}
          assignedStaffName={assignedProfile?.full_name ?? null}
          staffOptions={staffProfiles ?? []}
          canEdit={canEditEnquiries}
        />
      </div>
    </div>
  );
}
