import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { EnquiryForm } from '@/features/front-office/enquiry-form';
import { requirePage } from '@/lib/auth/session';
import { canEdit } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { asStringArray } from '@/features/front-office/schema';

export const metadata: Metadata = { title: 'New Enquiry - Front Office' };

export default async function NewEnquiryPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const session = await requirePage('front_office');
  
  const canEditEnquiries = canEdit({ role: session.role, permissions: session.permissions }, 'front_office');
  if (!canEditEnquiries) notFound();

  const supabase = await createClient();
  const [{ data: staff }, { data: settings }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name')
      .eq('school_id', session.schoolId)
      .eq('is_active', true)
      .in('role', ['admin', 'staff', 'teacher'])
      .order('full_name'),
    supabase.from('front_office_settings').select('enquiry_types').eq('school_id', session.schoolId).single(),
  ]);

  return (
    <div className="max-w-3xl mx-auto w-full">
      <PageHeader
        title="Log Enquiry"
        description="Record a new enquiry, complaint, or courier parcel."
        breadcrumbs={[
          { label: 'Front Desk', href: '/front-office' },
          { label: 'Enquiries', href: '/front-office/enquiries' },
          { label: 'New Enquiry' }
        ]}
      />
      <div className="mt-6">
        <EnquiryForm 
          staff={staff ?? []}
          allowedTypes={
            asStringArray(settings?.enquiry_types).length > 0
              ? asStringArray(settings?.enquiry_types)
              : ['general', 'admission', 'complaint', 'courier', 'other']
          }
          defaultType={(await searchParams).type}
        />
      </div>
    </div>
  );
}
