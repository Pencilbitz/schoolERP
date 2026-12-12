import 'server-only';

import { eqOperand } from '@/lib/db/filter-text';
import { fullName } from '@/lib/format';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { kioskDb, kioskNotInstalled } from '@/features/face/kiosk/db';
import { hashKioskToken, kioskBuild, looksLikeKioskToken } from '@/features/face/kiosk/token';
import {
  SCAN_RESULTS,
  type FaceTwin,
  type KioskInfo,
  type KioskRow,
  type KioskScanPage,
  type KioskScanResult,
  type LeftOutStaff,
  type ScanDetail,
} from '@/features/face/kiosk/types';

/** The private bucket a kiosk's punch photo goes in (0646 §20). */
export const KIOSK_PHOTO_BUCKET = 'face-captures';

/**
 * The kiosk a link opens, or null when the link is wrong or switched off.
 *
 * Service role, because the kiosk has no session: the link's key is its only
 * credential, and `kiosk_info` answers only for a live one — a kiosk not
 * switched off, at a school that is active.
 */
export async function getKioskByToken(token: string): Promise<KioskInfo | null> {
  if (!looksLikeKioskToken(token)) return null;

  const admin = kioskDb(createAdminClient());
  const { data, error } = await admin.rpc('kiosk_info', { p_token_hash: hashKioskToken(token) });
  if (error) {
    console.error('kiosk_info:', error.message);
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;

  const row = data as Record<string, unknown>;
  const schoolId = String(row.school_id);

  // The school's logo, the one its sign-in page shows. Read by id from the
  // kiosk's own answer, so a link can only ever show its own school's mark.
  const { data: school } = await admin
    .from('schools')
    .select('logo_url')
    .eq('id', schoolId)
    .maybeSingle();
  const logo = typeof school?.logo_url === 'string' ? school.logo_url.trim() : '';

  return {
    kioskId: String(row.kiosk_id),
    name: String(row.name),
    schoolName: String(row.school_name ?? '').trim() || 'Face attendance',
    logoUrl: logo || null,
    enabled: row.enabled === true,
    build: kioskBuild(),
  };
}

/** An open screen reports in every two minutes; two missed and it is not open. */
const ONLINE_WITHIN_MS = 5 * 60_000;

/**
 * Every kiosk of the reader's school, newest first. RLS: `attendance:view`.
 * Null when 0646 has not been run on this database yet.
 */
export async function getKiosks(): Promise<KioskRow[] | null> {
  const supabase = kioskDb(await createClient());
  const { data, error } = await supabase
    .from('face_kiosks')
    .select('id, name, created_at, last_seen_at, last_alive_at, revoked_at, ask_before_out')
    .order('created_at', { ascending: false });
  if (error && kioskNotInstalled(error)) return null;
  if (error) throw new Error(`Could not read the kiosks: ${error.message}`);

  const now = Date.now();
  return ((data ?? []) as Record<string, unknown>[]).map((k) => {
    const lastAliveAt = (k.last_alive_at as string | null) ?? null;
    return {
      id: String(k.id),
      name: String(k.name),
      createdAt: String(k.created_at),
      lastSeenAt: (k.last_seen_at as string | null) ?? null,
      revokedAt: (k.revoked_at as string | null) ?? null,
      lastAliveAt,
      online: !!lastAliveAt && now - new Date(lastAliveAt).getTime() < ONLINE_WITHIN_MS,
      askBeforeOut: k.ask_before_out !== false,
    };
  });
}

/**
 * Full names for a set of staff, read with the service role and held to the
 * reader's school.
 *
 * The service role because the reader may hold `attendance` and not `staff`
 * (whose RLS guards the staff table) — the page has already required
 * `attendance:view`, and these are the school's own staff on its own log. The
 * school filter is what keeps that honest.
 */
async function namesOf(ids: string[], schoolId: string): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const admin = kioskDb(createAdminClient());
  const { data } = await admin
    .from('staff')
    .select('id, first_name, last_name')
    .eq('school_id', schoolId)
    .in('id', ids);
  return new Map(
    ((data ?? []) as { id: string; first_name: string | null; last_name: string | null }[]).map(
      (p) => [p.id, fullName(p.first_name, p.last_name)],
    ),
  );
}

export interface KioskScanFilter {
  /** From this moment on; null for everything. */
  since: string | null;
  result: KioskScanResult | null;
  kioskId: string | null;
  staffId: string | null;
  page: number;
  pageSize: number;
}

const percent = (score: unknown) =>
  score === null || score === undefined
    ? null
    : Math.round(Math.max(0, Math.min(1, Number(score))) * 100);

const emptyCounts = () =>
  Object.fromEntries(SCAN_RESULTS.map((result) => [result, 0])) as Record<KioskScanResult, number>;

/**
 * One page of the answers the school's kiosks gave, newest first, and how many
 * of each kind the period holds. RLS decides which rows (`attendance:view`).
 * The photo kept with a punch is signed through the reader's own session, so
 * the storage policy on `face-captures` has the last word on who sees a face.
 */
export async function getKioskScans(
  filter: KioskScanFilter,
  schoolId: string,
): Promise<KioskScanPage> {
  const supabase = kioskDb(await createClient());
  const scoped = (head: boolean) => {
    let query = supabase
      .from('face_kiosk_scans')
      .select(
        head
          ? 'id'
          : 'id, kiosk_id, staff_id, other_staff_id, result, punch_type, punch_id, score, runner_up, detail, created_at',
        { count: 'exact', head },
      );
    if (filter.since) query = query.gte('created_at', filter.since);
    if (filter.kioskId) query = query.eq('kiosk_id', filter.kioskId);
    if (filter.staffId) {
      const who = eqOperand(filter.staffId);
      query = query.or(`staff_id.eq.${who},other_staff_id.eq.${who}`);
    }
    return query;
  };

  const start = (filter.page - 1) * filter.pageSize;
  let list = scoped(false);
  if (filter.result) list = list.eq('result', filter.result);

  const [{ data, error, count }, ...tallies] = await Promise.all([
    list.order('created_at', { ascending: false }).range(start, start + filter.pageSize - 1),
    ...SCAN_RESULTS.map((result) => scoped(true).eq('result', result)),
  ]);
  const counts = emptyCounts();
  SCAN_RESULTS.forEach((result, i) => {
    counts[result] = tallies[i]?.count ?? 0;
  });

  // Past the last page (a bookmarked one, a longer period since shortened):
  // PostgREST answers 416, which is an empty page rather than a failure.
  if (error && (kioskNotInstalled(error) || error.code === 'PGRST103')) {
    return { rows: [], total: count ?? 0, counts };
  }
  if (error) throw new Error(`Could not read the kiosk log: ${error.message}`);

  type Scan = {
    id: string;
    kiosk_id: string;
    staff_id: string | null;
    other_staff_id: string | null;
    result: KioskScanResult;
    punch_type: string | null;
    punch_id: string | null;
    score: number | string | null;
    runner_up: number | string | null;
    detail: Partial<ScanDetail> | null;
    created_at: string;
  };
  const rows = (data ?? []) as unknown as Scan[];
  if (!rows.length) return { rows: [], total: count ?? 0, counts };

  const kioskIds = [...new Set(rows.map((r) => r.kiosk_id))];
  const staffIds = [
    ...new Set(rows.flatMap((r) => [r.staff_id, r.other_staff_id]).filter(Boolean)),
  ] as string[];
  const punchIds = rows.map((r) => r.punch_id).filter(Boolean) as string[];

  const [{ data: kiosks }, names, photos] = await Promise.all([
    supabase.from('face_kiosks').select('id, name').in('id', kioskIds),
    namesOf(staffIds, schoolId),
    photosOf(supabase, punchIds, schoolId),
  ]);
  const kioskName = new Map(
    ((kiosks ?? []) as { id: string; name: string }[]).map((k) => [k.id, k.name]),
  );

  return {
    total: count ?? rows.length,
    counts,
    rows: rows.map((r) => ({
      id: r.id,
      kioskName: kioskName.get(r.kiosk_id) ?? 'Kiosk',
      personName: r.staff_id ? (names.get(r.staff_id) ?? null) : null,
      otherPersonName: r.other_staff_id ? (names.get(r.other_staff_id) ?? null) : null,
      result: r.result,
      punchType: r.punch_type,
      createdAt: r.created_at,
      match: percent(r.score),
      nextMatch: percent(r.runner_up),
      detail: r.detail && typeof r.detail === 'object' ? r.detail : null,
      photoUrl: r.punch_id ? (photos.get(r.punch_id) ?? null) : null,
    })),
  };
}

/**
 * The photos kept with a page's punches, signed for five minutes. The photo
 * hangs off the check that made the punch (`kiosk_attach_photo` sets
 * `face_verifications.selfie_path`), and each path is checked to sit in the
 * school's own folder before it is signed.
 */
async function photosOf(
  supabase: ReturnType<typeof kioskDb>,
  punchIds: string[],
  schoolId: string,
): Promise<Map<string, string>> {
  if (!punchIds.length) return new Map();
  const { data, error } = await supabase
    .from('face_verifications')
    .select('punch_id, selfie_path')
    .in('punch_id', punchIds)
    .not('selfie_path', 'is', null);
  if (error) {
    console.error('kiosk log photos:', error.message);
    return new Map();
  }
  const own = ((data ?? []) as { punch_id: string; selfie_path: string }[]).filter((p) =>
    p.selfie_path.startsWith(`${schoolId}/`),
  );
  if (!own.length) return new Map();

  const { data: signed } = await supabase.storage
    .from(KIOSK_PHOTO_BUCKET)
    .createSignedUrls(
      own.map((p) => p.selfie_path),
      300,
    );
  const byPath = new Map<string, string>();
  for (const row of signed ?? []) {
    // Reported per object rather than thrown: one unreadable photo must not
    // take the log down — that row simply shows no picture.
    if (row.path && row.signedUrl) byPath.set(row.path, row.signedUrl);
  }
  const out = new Map<string, string>();
  for (const p of own) {
    const url = byPath.get(p.selfie_path);
    if (url) out.set(p.punch_id, url);
  }
  return out;
}

/** Everybody the kiosk has named in the last 90 days, for the log's filter. */
export async function getKioskPeople(schoolId: string): Promise<{ id: string; name: string }[]> {
  const supabase = kioskDb(await createClient());
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('face_kiosk_scans')
    .select('staff_id')
    .not('staff_id', 'is', null)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) {
    if (!kioskNotInstalled(error)) console.error('getKioskPeople:', error.message);
    return [];
  }
  const ids = [...new Set(((data ?? []) as { staff_id: string }[]).map((r) => r.staff_id))];
  const names = await namesOf(ids, schoolId);
  return [...names]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Active staff the kiosk cannot recognise, because no face of theirs is
 * approved with a descriptor. Service role, held to the school, for the same
 * reason as the names above.
 */
export async function getStaffWithoutFace(schoolId: string): Promise<string[]> {
  const admin = kioskDb(createAdminClient());
  const [{ data: staff, error }, { data: faces, error: facesError }] = await Promise.all([
    admin
      .from('staff')
      .select('id, first_name, last_name')
      .eq('school_id', schoolId)
      .eq('status', 'active')
      .limit(2000),
    admin
      .from('face_enrolments')
      .select('staff_id')
      .eq('school_id', schoolId)
      .eq('status', 'approved')
      .not('descriptor', 'is', null)
      .limit(2000),
  ]);
  if (error || facesError) {
    // Before 0646 there is no descriptor column to ask about; say nothing.
    const failure = error ?? facesError;
    if (failure && !/descriptor/.test(failure.message)) {
      console.error('getStaffWithoutFace:', failure.message);
    }
    return [];
  }
  const enrolled = new Set(((faces ?? []) as { staff_id: string }[]).map((f) => f.staff_id));
  return ((staff ?? []) as { id: string; first_name: string | null; last_name: string | null }[])
    .filter((s) => !enrolled.has(s.id))
    .map((s) => fullName(s.first_name, s.last_name))
    .sort((a, b) => a.localeCompare(b));
}

/** Staff the office left out of the kiosk (`face_staff_options.use_kiosk = false`). */
export async function getLeftOutStaff(schoolId: string): Promise<LeftOutStaff[]> {
  const supabase = kioskDb(await createClient());
  const { data, error } = await supabase
    .from('face_staff_options')
    .select('staff_id')
    .eq('use_kiosk', false);
  if (error) {
    if (!kioskNotInstalled(error)) console.error('getLeftOutStaff:', error.message);
    return [];
  }
  const ids = ((data ?? []) as { staff_id: string }[]).map((r) => r.staff_id);
  const names = await namesOf(ids, schoolId);
  return ids.map((id) => ({ id, name: names.get(id) ?? 'Someone' }));
}

/**
 * Faces the kiosk found approved for two members of staff, still unresolved.
 *
 * Read from the kiosk's own log — comparing every approved face with every
 * other is too slow for a page — and kept only while both still have an
 * approved face and the kiosk still looks for both, so a pair disappears the
 * moment the office settles it either way.
 */
export async function getFaceTwins(
  schoolId: string,
  leftOut: LeftOutStaff[],
): Promise<FaceTwin[]> {
  const supabase = kioskDb(await createClient());
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('face_kiosk_scans')
    .select('staff_id, other_staff_id, created_at')
    .eq('result', 'duplicate')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) {
    if (!kioskNotInstalled(error)) console.error('getFaceTwins:', error.message);
    return [];
  }

  const pairs = new Map<string, { ids: [string, string]; lastSeenAt: string }>();
  for (const r of (data ?? []) as {
    staff_id: string | null;
    other_staff_id: string | null;
    created_at: string;
  }[]) {
    if (!r.staff_id || !r.other_staff_id) continue;
    const ids = [r.staff_id, r.other_staff_id].sort() as [string, string];
    const key = ids.join(':');
    if (!pairs.has(key)) pairs.set(key, { ids, lastSeenAt: r.created_at });
  }
  if (!pairs.size) return [];

  const everyone = [...new Set([...pairs.values()].flatMap((p) => p.ids))];
  const admin = kioskDb(createAdminClient());
  const [{ data: enrolled }, names] = await Promise.all([
    admin
      .from('face_enrolments')
      .select('staff_id')
      .eq('school_id', schoolId)
      .eq('status', 'approved')
      .in('staff_id', everyone),
    namesOf(everyone, schoolId),
  ]);
  const skipped = new Set(leftOut.map((p) => p.id));
  const stillEnrolled = new Set(((enrolled ?? []) as { staff_id: string }[]).map((e) => e.staff_id));

  return [...pairs.values()]
    .filter((p) => p.ids.every((id) => stillEnrolled.has(id) && !skipped.has(id)))
    .map((p) => ({
      ids: p.ids,
      names: [names.get(p.ids[0]) ?? 'Someone', names.get(p.ids[1]) ?? 'Someone'] as [
        string,
        string,
      ],
      lastSeenAt: p.lastSeenAt,
    }));
}
