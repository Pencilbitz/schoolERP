import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { requireSession } from '@/lib/auth/session';
import { SchoolSetupForm } from './setup-form';

export const metadata: Metadata = { title: 'Set up your school' };

/**
 * First-run wizard for an authenticated admin who is not yet bound to a tenant.
 * Anyone who already has a school is bounced straight into the dashboard.
 */
export default async function SetupPage() {
  const session = await requireSession();
  if (session.role === 'super_admin') redirect('/master');
  if (session.profile.school_id) redirect('/dashboard');

  return <SchoolSetupForm />;
}
