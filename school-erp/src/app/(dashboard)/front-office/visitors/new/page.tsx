import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { RegisterVisitorForm } from '@/features/front-office/register-visitor-form';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Register visitor' };

export default async function NewVisitorPage() {
  const session = await requirePage('front_office', 'edit');
  const supabase = await createClient();

  const [{ data: hosts }, { data: departments }, { data: settings }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name')
      .eq('school_id', session.schoolId)
      .eq('is_active', true)
      .in('role', ['admin', 'staff', 'teacher'])
      .order('full_name'),
    supabase
      .from('departments')
      .select('id, name')
      .eq('school_id', session.schoolId)
      .order('name'),
    supabase
      .from('front_office_settings')
      .select('expected_visit_duration_minutes')
      .eq('school_id', session.schoolId)
      .single(),
  ]);

  return (
    <>
      <PageHeader
        title="Register Visitor"
        description="Meeting details and, if needed, a blacklist check happen automatically on submit."
        breadcrumbs={[
          { label: 'Front Desk', href: '/front-office' },
          { label: 'Visitors', href: '/front-office/visitors' },
          { label: 'Register' },
        ]}
      />
      <RegisterVisitorForm
        schoolId={session.schoolId}
        hostOptions={(hosts ?? []).map((host) => ({
          value: host.id,
          label: host.full_name ?? 'Unnamed',
        }))}
        departmentOptions={(departments ?? []).map((dept) => ({ value: dept.id, label: dept.name }))}
        defaultExpectedDurationMinutes={settings?.expected_visit_duration_minutes ?? 60}
      />
    </>
  );
}
 
