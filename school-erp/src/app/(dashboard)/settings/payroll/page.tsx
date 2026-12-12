import { redirect } from 'next/navigation';

import { requirePage } from '@/lib/auth/session';

export default async function PayrollSettingsPage() {
  await requirePage('settings');
  redirect('/settings/payroll/components');
}
