import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import type { License, LicenseEvent, LicensePhase } from '@/features/platform/licenses/types';

/**
 * Licences, with where each one actually stands.
 *
 * The standing — seats against the real roll, days to expiry, which phase of
 * the staged lapse — comes from `license_standing` in the database rather than
 * being recomputed here, so the console and anything else that asks agree.
 *
 * One RPC per licence looks wasteful and is not: the estate is tens of rows,
 * not thousands, and the alternative is a second copy of the phase rules in
 * TypeScript that drifts from the first one.
 */
export async function listLicenses(): Promise<License[]> {
  const admin = createAdminClient();

  const [{ data: licenses }, { data: schools }, { data: events }, { data: profiles }] =
    await Promise.all([
      admin.from('platform_licenses').select('*').order('created_at', { ascending: false }),
      admin.from('schools').select('id, name, code'),
      admin
        .from('platform_license_events')
        .select('*')
        .order('created_at', { ascending: false }),
      admin.from('profiles').select('id, full_name, email'),
    ]);

  const schoolById = new Map((schools ?? []).map((s) => [s.id, s]));
  const nameById = new Map(
    (profiles ?? []).map((p) => [p.id, p.full_name ?? p.email ?? 'Unknown']),
  );

  const eventsByLicense = new Map<string, LicenseEvent[]>();
  for (const e of events ?? []) {
    const list = eventsByLicense.get(e.license_id) ?? [];
    list.push({
      id: e.id,
      kind: e.kind,
      detail: e.detail,
      actorName: e.actor_id ? (nameById.get(e.actor_id) ?? null) : null,
      createdAt: e.created_at,
    });
    eventsByLicense.set(e.license_id, list);
  }

  const standings = await Promise.all(
    (licenses ?? []).map((l) => admin.rpc('license_standing', { p_license: l.id })),
  );

  return (licenses ?? []).map((l, i) => {
    const school = schoolById.get(l.school_id);
    const standing = (standings[i]?.data ?? {}) as {
      seats?: number;
      used?: number;
      over_by?: number;
      days_to_expiry?: number | null;
      phase?: string;
    };

    return {
      id: l.id,
      schoolId: l.school_id,
      schoolName: school?.name ?? 'Unknown school',
      schoolCode: school?.code ?? null,
      licenseKey: l.license_key,
      status: l.status,
      seats: l.seats,
      overSeatPolicy: l.over_seat_policy,
      issuedOn: l.issued_on,
      expiresOn: l.expires_on,
      graceDays: l.grace_days,
      notes: l.notes,
      seatsUsed: standing.used ?? 0,
      overBy: standing.over_by ?? 0,
      daysToExpiry: standing.days_to_expiry ?? null,
      phase: (standing.phase ?? l.status) as LicensePhase,
      events: eventsByLicense.get(l.id) ?? [],
    };
  });
}

/** Schools that have no live licence, for the issue picker. */
export async function listUnlicensedSchools(): Promise<{ id: string; label: string }[]> {
  const admin = createAdminClient();

  const [{ data: schools }, { data: licensed }] = await Promise.all([
    admin.from('schools').select('id, name, code').eq('is_active', true).order('name'),
    admin.from('platform_licenses').select('school_id').in('status', ['active', 'suspended']),
  ]);

  const taken = new Set((licensed ?? []).map((l) => l.school_id));
  return (schools ?? [])
    .filter((s) => !taken.has(s.id))
    .map((s) => ({ id: s.id, label: s.code ? `${s.name} (${s.code})` : s.name }));
}
