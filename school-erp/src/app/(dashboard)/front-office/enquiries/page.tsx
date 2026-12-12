import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { canEdit } from '@/lib/auth/permissions';
import { EnquiriesManager, type EnquiryListRow } from '@/features/front-office/enquiries-manager';

export const metadata: Metadata = { title: 'Enquiries - Front Office' };

export default async function EnquiriesPage() {
  const session = await requirePage('front_office');
  const supabase = await createClient();

  const { data: enquiries } = await supabase
    .from('front_office_enquiries')
    .select('id, enquiry_no, type, enquirer_name, contact, assigned_to, status, created_at, sla_due_at')
    .order('created_at', { ascending: false })
    .limit(200);

  const assignedToIds = [
    ...new Set(
      (enquiries ?? [])
        .map((e) => e.assigned_to)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const { data: staffProfiles } = assignedToIds.length > 0 
    ? await supabase.from('profiles').select('id, full_name').in('id', assignedToIds)
    : { data: [] };

  const staffNameById = new Map((staffProfiles ?? []).map(s => [s.id, s.full_name]));

  const rows: EnquiryListRow[] = (enquiries ?? []).map((enquiry) => ({
    id: enquiry.id,
    enquiryNo: enquiry.enquiry_no,
    type: enquiry.type,
    enquirerName: enquiry.enquirer_name,
    contact: enquiry.contact,
    assignedToName: enquiry.assigned_to ? (staffNameById.get(enquiry.assigned_to) ?? null) : null,
    status: enquiry.status,
    createdAt: enquiry.created_at,
    slaDueAt: enquiry.sla_due_at,
  }));

  const canEditEnquiries = canEdit({ role: session.role, permissions: session.permissions }, 'front_office');

  return (
    <>
      <PageHeader
        title="Enquiries"
        description="See front office questions and follow up on them."
        breadcrumbs={[{ label: 'Front Desk', href: '/front-office' }, { label: 'Enquiries' }]}
      />
      <EnquiriesManager
        enquiries={rows}
        canEdit={canEditEnquiries}
      />
    </>
  );
}
