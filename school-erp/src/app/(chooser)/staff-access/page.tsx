import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { brandingForHost } from '@/features/auth/branding';
import { listSchoolsForStaff, staffMemberByEmail } from '@/features/internal-staff/queries';
import { INTERNAL_STAFF_ROLE } from '@/lib/auth/internal-staff';
import { createClient } from '@/lib/supabase/server';

import { StaffSchoolPicker } from './staff-school-picker';

export const metadata: Metadata = { title: 'Open a school' };

/**
 * Where a SchoolRadar employee lands after Google sign-in, and comes back to
 * switch schools (0707).
 *
 * Every active school is listed. What the employee may do — view only, or
 * view and edit until a date or always — is set for them in the CRM and is the
 * same in every school. On a school's own address the list is that school
 * alone.
 */
export default async function StaffAccessPage() {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims as { sub?: string; email?: string } | undefined;
  if (!claims?.sub) redirect('/login');

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name, email')
    .eq('id', claims.sub)
    .maybeSingle();

  const accountRole: string | undefined = profile?.role;
  if (accountRole !== INTERNAL_STAFF_ROLE) redirect('/');

  const member = await staffMemberByEmail(claims.email ?? profile?.email);
  // The middleware signs a refused employee out; this covers the moment between.
  if (!member?.canSignIn) redirect('/login?error=staff_blocked');

  const [schools, hostSchool] = await Promise.all([listSchoolsForStaff(), brandingForHost()]);
  const shown = hostSchool ? schools.filter((school) => school.id === hostSchool.id) : schools;

  return (
    <StaffSchoolPicker
      schools={shown}
      userName={member.fullName || profile?.full_name || member.email}
      mode={member.mode}
      writeUntil={member.mode === 'write' ? member.writeUntil : null}
      lockedSchoolName={hostSchool?.name ?? null}
    />
  );
}
