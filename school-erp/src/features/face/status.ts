/**
 * What `my_face_status()` says about the signed-in person, as typed data.
 *
 * ── Why this file has no directive ─────────────────────────────────────────
 * It is read on both sides: the dashboard asks on the server whether to draw
 * the face panel at all, and the panel asks again in the browser after a
 * registration or a punch. A function exported from a `'use client'` module
 * reaches a server module as a client-reference proxy, which type-checks and
 * then fails when called — so the parser lives here, plain, and both import it.
 *
 * ── Read defensively ───────────────────────────────────────────────────────
 * 0646 changed this function's shape to jsonb. Until it is applied the old
 * function answers with rows instead, and anything that is not an object reads
 * as "nothing to show" rather than as a half-filled status. A failed read is
 * the same: closed, never a guess that offers a button the server refuses.
 */

export type FaceState = 'none' | 'pending' | 'approved' | 'rejected' | (string & {});

export type PunchType = 'in' | 'out';

export interface FaceToday {
  /** The school's calendar day, `YYYY-MM-DD`. */
  date: string | null;
  status: string | null;
  firstIn: string | null;
  /** Only once there is more than one punch — a lone punch is not an out. */
  lastOut: string | null;
  punches: number;
  /** The last in or out today, from any surface — a terminal's too. */
  lastType: PunchType | null;
  lastAt: string | null;
}

export interface FaceStatus {
  enabled: boolean;
  linked: boolean;
  active: boolean;
  staffId: string | null;
  /** The live enrolment's state: pending beats approved beats rejected. */
  state: FaceState;
  enrolmentId: string | null;
  /** An approved face exists — it keeps working while a new one waits. */
  hasApproved: boolean;
  submittedAt: string | null;
  decidedAt: string | null;
  /** Why a rejection was a rejection. Null unless rejected with a reason. */
  decisionNote: string | null;
  consentVersion: string;
  capturesRequired: number;
  captures: number;
  /** Extra looks (glasses) on the approved face. */
  looks: number;
  /** The floors `submit_face_enrolment` judges each capture against. */
  captureQualityFloor: number;
  frontQualityFloor: number;
  requireLiveness: boolean;
  /** Whether a punch from a browser is allowed for this person. */
  webPunch: boolean;
  /** The school checks the campus on every punch. */
  locationRequired: boolean;
  today: FaceToday;
  nextPunch: PunchType;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

const num = (value: unknown, fallback: number): number => {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
};

const punchType = (value: unknown): PunchType | null =>
  value === 'in' || value === 'out' ? value : null;

/** The jsonb `my_face_status()` returns, or null when it is not that shape. */
export function parseFaceStatus(data: unknown): FaceStatus | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const row = data as Record<string, unknown>;
  if (typeof row.enabled !== 'boolean') return null;

  const day =
    row.today && typeof row.today === 'object' && !Array.isArray(row.today)
      ? (row.today as Record<string, unknown>)
      : {};

  return {
    enabled: row.enabled,
    linked: row.linked === true,
    active: row.active === true,
    staffId: text(row.staff_id),
    state: text(row.status) ?? 'none',
    enrolmentId: text(row.enrolment_id),
    hasApproved: row.has_approved === true,
    submittedAt: text(row.submitted_at),
    decidedAt: text(row.decided_at),
    decisionNote: text(row.decision_note),
    consentVersion: text(row.consent_version) ?? 'v1',
    capturesRequired: num(row.captures_required, 3),
    captures: num(row.captures, 0),
    looks: num(row.looks, 0),
    captureQualityFloor: num(row.capture_quality_floor, 0.4),
    frontQualityFloor: num(row.front_quality_floor, 0.7),
    requireLiveness: row.require_liveness !== false,
    webPunch: row.web_punch === true,
    locationRequired: row.location_required === true,
    today: {
      date: text(day.date),
      status: text(day.status),
      firstIn: text(day.first_in),
      lastOut: text(day.last_out),
      punches: num(day.punches, 0),
      lastType: punchType(day.last_type),
      lastAt: text(day.last_at),
    },
    nextPunch: punchType(row.next_punch) ?? 'in',
  };
}

/**
 * Which of the two cards this person gets, if either.
 *
 * Nothing at all for a school with face attendance off, a login with no staff
 * record, or a staff record that is not active — every one of those is refused
 * by the server, and a card certain to be refused reads as the feature being
 * broken rather than as not being switched on.
 *
 *   - registration: no approved face yet, a rejection to answer, or a new
 *     registration waiting while the old face keeps working;
 *   - punch: an approved face AND a browser punch allowed for this person
 *     (the school's switch, narrowed per person by the office).
 */
export function faceCards(status: FaceStatus | null): {
  enrolment: boolean;
  punch: boolean;
} {
  if (!status || !status.enabled || !status.linked || !status.active || !status.staffId) {
    return { enrolment: false, punch: false };
  }
  return {
    enrolment: !status.hasApproved || status.state === 'pending' || status.state === 'rejected',
    punch: status.hasApproved && status.webPunch,
  };
}
