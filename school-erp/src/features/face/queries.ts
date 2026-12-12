import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import type {
  FaceEnrolmentReviewRow,
  FaceEnrolmentRow,
  FaceEnrolmentStatus,
  FaceSettingsRow,
  FaceStaffOptionRow,
  FaceVerificationRow,
} from '@/types/database';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/**
 * ── No descriptor leaves this file ─────────────────────────────────────────
 * Every select below names its columns. `face_enrolments.descriptor` and the
 * samples' are 192 numbers derived from somebody's face, and a page that
 * carries them leaks something nobody can reissue — so `select('*')` is not
 * used on either table, and the row types handed to the page omit them.
 */
const ENROLMENT_COLUMNS =
  'id, school_id, staff_id, descriptor_model, angle, self_similarity, model_version, quality_score, selfie_path, consent_given_at, consent_version, retain_until, status, decided_by, decided_at, decision_note, enrolled_by, created_at, updated_at';

type EnrolmentColumns = Omit<FaceEnrolmentRow, 'descriptor' | 'embedding'>;

/** One registration pose, photographed — the three the reviewer compares. */
export interface FacePose {
  angle: string;
  quality: number | null;
  /** A short-lived signed URL. Null when the photograph could not be signed. */
  url: string | null;
}

/** What `face_enrolment_review()` says about one live enrolment. */
export interface FaceReview {
  weakestAngle: string | null;
  agreement: number | null;
  bar: number | null;
  looks: number;
  learned: number;
  learnedLast: string | null;
  lookalike: { staffId: string; name: string; score: number | null } | null;
}

export interface FaceEnrolmentWithStaff extends EnrolmentColumns {
  staff_name: string;
  employee_no: string | null;
  department: string | null;
  decided_by_name: string | null;
  /** A short-lived signed URL — the bucket is private and stays that way. */
  selfie_url: string | null;
  /** Registration poses on file (front, left, right). */
  sample_count: number;
  /** The poses themselves, signed, for a live enrolment. Empty otherwise. */
  poses: FacePose[];
  /**
   * Whether 0646 stored the face reading. An enrolment from before it (0174's
   * one-photo request) has none, can never match anybody, and is refused
   * approval by `decide_face_enrolment`.
   */
  has_reading: boolean;
  review: FaceReview | null;
}

export interface FaceVerificationWithStaff extends FaceVerificationRow {
  staff_name: string;
  selfie_url: string | null;
}

/** How long a signed photograph stays readable. Five minutes: long enough to decide. */
const SIGNED_FOR_SECONDS = 300;

/**
 * Signed URLs for a batch of private objects.
 *
 * One call for the whole page rather than one per row, and they expire — the
 * whole point of `face-captures` being private is that a face is not served
 * from a URL that keeps working after the page is closed.
 */
async function signAll(
  supabase: SupabaseClient,
  paths: (string | null)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(paths.filter((path): path is string => Boolean(path)))];
  if (wanted.length === 0) return new Map();

  const { data } = await supabase.storage
    .from('face-captures')
    .createSignedUrls(wanted, SIGNED_FOR_SECONDS);

  const pairs: [string, string][] = [];
  for (const row of data ?? []) {
    // `createSignedUrls` reports per-object failures inline rather than
    // throwing, so a single unreadable path must not take the page down —
    // that row simply renders without a photograph.
    if (row.path && row.signedUrl) pairs.push([row.path, row.signedUrl]);
  }
  return new Map(pairs);
}

export async function getFaceSettings(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<FaceSettingsRow | null> {
  const { data } = await supabase
    .from('face_settings')
    .select('*')
    .eq('school_id', schoolId)
    .maybeSingle();
  return (data ?? null) as FaceSettingsRow | null;
}

/**
 * The reader's own staff id, so the queue can say "your own face" instead of
 * offering an Approve that `decide_face_enrolment` would refuse.
 */
export async function getMyStaffId(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase.rpc('my_staff_id');
  if (error) console.error('[face] my_staff_id failed:', error.message);
  return typeof data === 'string' && data.trim() !== '' ? data : null;
}

/**
 * What the reviewer judges by, keyed by enrolment.
 *
 * Empty rather than failing the page: the queue still works without it, and
 * `decide_face_enrolment` refuses poses that disagree whatever this says.
 */
async function getReviews(supabase: SupabaseClient): Promise<Map<string, FaceReview>> {
  const { data, error } = await supabase.rpc('face_enrolment_review');
  if (error) {
    console.error('[face] face_enrolment_review failed:', error.message);
    return new Map();
  }
  const num = (value: unknown) =>
    value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value);

  return new Map(
    ((data ?? []) as FaceEnrolmentReviewRow[]).map((row) => [
      row.enrolment_id,
      {
        weakestAngle: row.weakest_angle,
        agreement: num(row.agreement),
        bar: num(row.bar),
        looks: Number(row.looks ?? 0),
        learned: Number(row.learned ?? 0),
        learnedLast: row.learned_last,
        lookalike: row.lookalike_staff_id
          ? {
              staffId: row.lookalike_staff_id,
              name: row.lookalike_name?.trim() || 'another member of staff',
              score: num(row.lookalike_score),
            }
          : null,
      },
    ]),
  );
}

export async function getFaceEnrolments(
  supabase: SupabaseClient,
): Promise<FaceEnrolmentWithStaff[]> {
  const { data } = await supabase
    .from('face_enrolments')
    .select(ENROLMENT_COLUMNS)
    // Pending first: this screen exists to clear a queue, and a list ordered by
    // date alone buries the only rows that need a decision.
    .order('status')
    .order('created_at', { ascending: false });

  const rows = (data ?? []) as unknown as EnrolmentColumns[];
  if (rows.length === 0) return [];

  const staffIds = [
    ...new Set(rows.flatMap((row) => [row.staff_id, row.decided_by]).filter(Boolean) as string[]),
  ];

  const [{ data: staffRows }, { data: samples }, reviews] = await Promise.all([
    supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, department')
      .in('id', staffIds),
    // The registration poses only — no descriptor, and not the looks or the
    // learned samples, which the review counts instead.
    supabase
      .from('face_enrolment_samples')
      .select('enrolment_id, angle, selfie_path, quality_score')
      .in('enrolment_id', rows.map((row) => row.id))
      .in('angle', ['front', 'left', 'right', 'up', 'down']),
    getReviews(supabase),
  ]);

  const poseRows = (samples ?? []) as {
    enrolment_id: string;
    angle: string;
    selfie_path: string | null;
    quality_score: number | null;
  }[];

  // The poses are signed for the live enrolments alone — the reviewer compares
  // them. A decided one shows its main photograph and nothing more.
  const live = new Set(
    rows.filter((row) => row.status === 'pending' || row.status === 'approved').map((row) => row.id),
  );
  const urls = await signAll(supabase, [
    ...rows.map((row) => row.selfie_path),
    ...poseRows.filter((pose) => live.has(pose.enrolment_id)).map((pose) => pose.selfie_path),
  ]);

  const byId = new Map((staffRows ?? []).map((row) => [row.id, row]));
  const name = (id: string | null) => {
    if (!id) return null;
    const person = byId.get(id);
    return person ? fullName(person.first_name, person.last_name) : null;
  };

  const ORDER: Record<string, number> = { front: 0, left: 1, right: 2, up: 3, down: 4 };

  return rows.map((row) => {
    const person = byId.get(row.staff_id);
    const mine = poseRows
      .filter((pose) => pose.enrolment_id === row.id)
      .sort((a, b) => (ORDER[a.angle] ?? 9) - (ORDER[b.angle] ?? 9));
    return {
      ...row,
      staff_name: name(row.staff_id) ?? 'Unknown staff',
      employee_no: person?.employee_no ?? null,
      department: person?.department ?? null,
      decided_by_name: name(row.decided_by),
      selfie_url: row.selfie_path ? (urls.get(row.selfie_path) ?? null) : null,
      sample_count: mine.length,
      poses: live.has(row.id)
        ? mine.map((pose) => ({
            angle: pose.angle,
            quality: pose.quality_score === null ? null : Number(pose.quality_score),
            url: pose.selfie_path ? (urls.get(pose.selfie_path) ?? null) : null,
          }))
        : [],
      has_reading: row.descriptor_model !== null,
      review: reviews.get(row.id) ?? null,
    };
  });
}

/**
 * The verification log — every check, including the refusals.
 *
 * The refusals are the reason this is kept: a person told "your punch was not
 * accepted" needs somebody able to look at the photograph and say why.
 */
export async function getFaceVerifications(
  supabase: SupabaseClient,
  limit = 50,
): Promise<FaceVerificationWithStaff[]> {
  const { data } = await supabase
    .from('face_verifications')
    .select('*')
    .order('captured_at', { ascending: false })
    .limit(limit);

  const rows = (data ?? []) as FaceVerificationRow[];
  if (rows.length === 0) return [];

  const [{ data: staffRows }, urls] = await Promise.all([
    supabase
      .from('staff')
      .select('id, first_name, last_name')
      .in('id', [...new Set(rows.map((row) => row.staff_id))]),
    signAll(supabase, rows.map((row) => row.selfie_path)),
  ]);

  const byId = new Map((staffRows ?? []).map((row) => [row.id, row]));

  return rows.map((row) => {
    const person = byId.get(row.staff_id);
    return {
      ...row,
      staff_name: person ? fullName(person.first_name, person.last_name) : 'Unknown staff',
      selfie_url: row.selfie_path ? (urls.get(row.selfie_path) ?? null) : null,
    };
  });
}

/**
 * One member of staff, and every way the school can recognise them.
 *
 * ── Why the two systems are read together ──────────────────────────────────
 * They are separate by design — 0174's header says so at length — and that is
 * exactly why somebody has to be able to see them in one list. A school running
 * both has no screen that answers "can this person get in", because the wall
 * terminals know about fingers and this module knows about faces, and the
 * person standing at the gate does not care which table their credential is in.
 *
 * The rule the columns are laid out to show (0265): one fingerprint each, and a
 * face as well if they want one. Somebody with neither is the row worth
 * finding, and this list exists to make that row findable.
 *
 * ── The per-person face options (0646) ─────────────────────────────────────
 * The same list carries the two overrides the office sets one person at a
 * time: a punch from a browser (the school's setting, or always, or never),
 * and whether the door kiosk looks for this face at all.
 */
export interface FaceCoverageRow {
  staff_id: string;
  staff_name: string;
  employee_no: string | null;
  department: string | null;
  /** Their face registration, if it got as far as one. */
  face_status: FaceEnrolmentStatus | null;
  /** On a wall terminal at all — the PIN, not the finger. */
  on_terminals: boolean;
  /** Fingers a terminal actually holds. Capped at one by 0265. */
  fingerprints: number;
  /** Faces a TERMINAL holds. Not the same thing as `face_status`. */
  device_faces: number;
  /** A punch from a browser: the school's setting, or this person's override. */
  web_punch: FaceStaffOptionRow['web_punch'];
  /** Whether the door kiosk looks for this face. */
  use_kiosk: boolean;
}

export async function getFaceCoverage(supabase: SupabaseClient): Promise<FaceCoverageRow[]> {
  const [{ data: staffRows }, { data: faces }, { data: enrolments }, { data: options }] =
    await Promise.all([
      supabase
        .from('staff')
        .select('id, first_name, last_name, employee_no, department')
        .eq('status', 'active')
        .order('first_name'),
      // Approved and pending both: somebody waiting for a decision is not yet
      // covered, and a list that showed them as covered would hide the queue.
      supabase.from('face_enrolments').select('staff_id, status').in('status', ['approved', 'pending']),
      supabase.from('biometric_enrolments').select('id, staff_id').not('staff_id', 'is', null),
      supabase.from('face_staff_options').select('staff_id, web_punch, use_kiosk'),
    ]);

  const enrolmentIds = (enrolments ?? []).map((row) => row.id);
  const { data: onDevices } = enrolmentIds.length
    ? await supabase
        .from('biometric_device_users')
        .select('enrolment_id, fingerprints, faces')
        .in('enrolment_id', enrolmentIds)
    : { data: [] };

  // An approved face beats a pending one: approved is the one that works today,
  // and a pending one beside it is a new registration waiting behind it.
  const faceByStaff = new Map<string, FaceEnrolmentStatus>();
  for (const row of faces ?? []) {
    if (faceByStaff.get(row.staff_id) !== 'approved') {
      faceByStaff.set(row.staff_id, row.status as FaceEnrolmentStatus);
    }
  }
  const enrolmentByStaff = new Map(
    (enrolments ?? []).map((row) => [row.staff_id as string, row.id] as const),
  );
  const optionByStaff = new Map(
    ((options ?? []) as Pick<FaceStaffOptionRow, 'staff_id' | 'web_punch' | 'use_kiosk'>[]).map(
      (row) => [row.staff_id, row] as const,
    ),
  );

  /**
   * The MAXIMUM across terminals, not the sum — the same finger on three
   * devices is one finger, and adding them up would report an enrolment nobody
   * has. Same reasoning as `EnrolmentRow` in the biometric module.
   */
  const held = (enrolmentId: string | undefined, column: 'fingerprints' | 'faces') => {
    if (!enrolmentId) return 0;
    const mine = (onDevices ?? []).filter((row) => row.enrolment_id === enrolmentId);
    return mine.length === 0 ? 0 : Math.max(...mine.map((row) => row[column]));
  };

  return (staffRows ?? []).map((person) => {
    const enrolmentId = enrolmentByStaff.get(person.id);
    const option = optionByStaff.get(person.id);
    return {
      staff_id: person.id,
      staff_name: fullName(person.first_name, person.last_name),
      employee_no: person.employee_no,
      department: person.department,
      face_status: faceByStaff.get(person.id) ?? null,
      on_terminals: Boolean(enrolmentId),
      fingerprints: held(enrolmentId, 'fingerprints'),
      device_faces: held(enrolmentId, 'faces'),
      web_punch: option?.web_punch ?? 'default',
      use_kiosk: option?.use_kiosk ?? true,
    };
  });
}
