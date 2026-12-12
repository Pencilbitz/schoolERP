import 'server-only';

import { normaliseStaffEmail, type StaffMode } from '@/lib/auth/internal-staff';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Reads for the SchoolRadar team's access (0707). `internal_staff` is closed to
 * `authenticated`, so these use the service role, and every caller has already
 * established who is asking.
 */

export interface StaffMember {
  email: string;
  fullName: string | null;
  accessLevel: StaffMode;
  /** With `accessLevel` write: null = always, otherwise when write access ends. */
  writeUntil: string | null;
  canSignIn: boolean;
  /** What they may do right now, `writeUntil` applied. */
  mode: StaffMode;
}

export interface StaffSchoolOption {
  id: string;
  name: string;
  code: string;
}

export async function staffMemberByEmail(email: string | null | undefined): Promise<StaffMember | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('internal_staff')
    .select('email, full_name, access_level, write_until, can_sign_in')
    .eq('email', normaliseStaffEmail(email))
    .maybeSingle();

  if (!data) return null;
  const writeLive =
    data.access_level === 'write' &&
    (data.write_until === null || new Date(data.write_until).getTime() > Date.now());
  return {
    email: data.email,
    fullName: data.full_name,
    accessLevel: data.access_level,
    writeUntil: data.write_until,
    canSignIn: data.can_sign_in,
    mode: writeLive ? 'write' : 'read',
  };
}

/** Every active school. */
export async function listSchoolsForStaff(): Promise<StaffSchoolOption[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('schools')
    .select('id, name, code')
    .eq('is_active', true)
    .order('name')
    .limit(2000);
  return data ?? [];
}
