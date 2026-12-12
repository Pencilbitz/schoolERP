import { NextResponse } from 'next/server';

import { loadStaffOverview } from '@/features/staff/mobile-overview';
import { getAcademicYear } from '@/lib/academic-year';
import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/**
 * One colleague's 360 for the phone. Behind the staff page's own gate; the
 * payroll group behind the payroll grant. See `features/staff/mobile-overview.ts`.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  const staffId = body ? uuidOf(body, 'staffId') : null;
  if (!staffId) {
    return NextResponse.json({ ok: false, message: 'Name the person.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to open staff records.', async () => {
    const session = await requirePage('staff');
    const year = await getAcademicYear();
    const overview = await loadStaffOverview(
      await createClient(),
      staffId,
      { payroll: canView({ role: session.role, permissions: session.permissions }, 'payroll') },
      year.active?.start_date ?? null,
    );
    if (!overview) return { ok: false, message: 'That person could not be found.' };
    return { ok: true, overview };
  });
}
