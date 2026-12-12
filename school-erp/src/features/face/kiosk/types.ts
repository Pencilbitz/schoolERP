/**
 * The face kiosk (0646 §6, §19, §20). Shared by the server, the office's page
 * and the screen at the door — so nothing here may import server-only code.
 *
 * The CRM's design (its 0686–0738), on the ERP's own tables: `face_kiosks`,
 * `face_kiosk_scans` and `face_staff_options.use_kiosk`. Kept in this file
 * rather than `@/types/database` so the kiosk can be read before 0646 has run
 * on a database, and so its shapes travel with the feature.
 */

/** What the kiosk page is told about itself. Never an id-less secret, never a score. */
export interface KioskInfo {
  kioskId: string;
  name: string;
  schoolName: string;
  /** The school's logo, the same one its sign-in page shows. Null when none. */
  logoUrl: string | null;
  /**
   * The school's face attendance switch (`face_settings.is_enabled`). Off, the
   * screen waits rather than scanning: every scan would be refused, and the
   * link itself is still good for when the office turns it back on.
   */
  enabled: boolean;
  /** The build of the website this page came from. */
  build: string;
}

/**
 * The answer to one scan.
 *
 * `off`, `paused`, `busy` and `error` are the route's own: the link was
 * switched off, the school's face attendance is off, the kiosk scanned too
 * often in a minute, or the server could not be reached. `ask_out` saved
 * nothing: it would be an OUT well before the shift ends, and the screen asks
 * first.
 */
export type KioskResult =
  | 'punched'
  | 'recent'
  | 'ask_out'
  | 'no_match'
  | 'unsure'
  | 'no_face'
  | 'duplicate'
  | 'off'
  | 'paused'
  | 'busy'
  | 'error';

export interface KioskAnswer {
  result: KioskResult;
  name?: string;
  /** The person's staff number in this school, for the popup. */
  employeeNo?: string | null;
  /** `in` or `out`. */
  punchType?: string;
  punchedAt?: string;
  /** Today's first in and last out, for the popup's two times. */
  firstInAt?: string | null;
  lastOutAt?: string | null;
  /**
   * For "already in" / "already out": when a look at the screen will make the
   * next punch — ten seconds after the last one.
   */
  nextFrom?: string | null;
  /** For `ask_out`: when the person's shift ends. Null with no fixed end. */
  endsAt?: string | null;
  message?: string;
}

/**
 * How the picture was, sent with each scan and kept in the office's log so a
 * refusal can be explained. Numbers only; nothing here can be turned back into
 * a face.
 */
export interface ScanDetail {
  /** Face height as a share of the frame's shorter side. */
  face: number;
  yaw: number;
  pitch: number;
  /** Average brightness of the face, 0–255. */
  luma: number;
  /** How sharp the face is (variance of a Laplacian); higher is sharper. */
  sharp: number;
  /** Which try this was, from 1. */
  try: number;
  /** How many frames were put together for it. */
  frames: number;
}

/** The keys of `ScanDetail` the route keeps, whatever else was sent. */
export const SCAN_DETAIL_KEYS = ['face', 'yaw', 'pitch', 'luma', 'sharp', 'try', 'frames'] as const;

/** The face is darker than this: the light is behind the person, or there is none. */
export const TOO_DARK = 60;
/** The face is brighter than this: a lamp or a window is washing it out. */
export const TOO_BRIGHT = 215;
/** A face shorter than this share of the frame has too few pixels to be sure of. */
export const TOO_FAR = 0.3;
/** Degrees. Registered faces look straight ahead; past this the match drops away. */
export const TURNED = 15;

export type PictureProblem = 'dark' | 'bright' | 'turned' | 'far';

/** What was most likely wrong with a picture, worst first; null when nothing stands out. */
export function pictureProblem(detail: Partial<ScanDetail> | null): PictureProblem | null {
  if (!detail) return null;
  if (detail.luma !== undefined && detail.luma < TOO_DARK) return 'dark';
  if (detail.luma !== undefined && detail.luma > TOO_BRIGHT) return 'bright';
  if (Math.abs(detail.yaw ?? 0) > TURNED || Math.abs(detail.pitch ?? 0) > TURNED) return 'turned';
  if (detail.face !== undefined && detail.face < TOO_FAR) return 'far';
  return null;
}

/** One kiosk, as the office's list shows it. */
export interface KioskRow {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  /** When the open screen last reported in. Null when it has never been opened. */
  lastAliveAt: string | null;
  /** Reported in within the last few minutes. */
  online: boolean;
  /** Ask before an early OUT. */
  askBeforeOut: boolean;
}

export type KioskScanResult =
  | 'punched'
  | 'recent'
  | 'asked_out'
  | 'no_match'
  | 'unsure'
  | 'no_face'
  | 'duplicate';

export const SCAN_RESULTS: readonly KioskScanResult[] = [
  'punched',
  'recent',
  'asked_out',
  'no_match',
  'unsure',
  'duplicate',
  'no_face',
];

/** One line of the scan log. */
export interface KioskScanRow {
  id: string;
  kioskName: string;
  personName: string | null;
  /** For a duplicate: the other member of staff the same face is approved on. */
  otherPersonName: string | null;
  result: KioskScanResult;
  punchType: string | null;
  createdAt: string;
  /** How alike the face was to the closest registration, 0–100. */
  match: number | null;
  /** The same for the next closest person. */
  nextMatch: number | null;
  detail: Partial<ScanDetail> | null;
  /** The photo saved with a punch, signed for a few minutes. */
  photoUrl: string | null;
}

/** One page of the log, and what the whole period holds. */
export interface KioskScanPage {
  rows: KioskScanRow[];
  total: number;
  counts: Record<KioskScanResult, number>;
}

/** One face approved for two members of staff, as the kiosk found it. */
export interface FaceTwin {
  ids: [string, string];
  names: [string, string];
  lastSeenAt: string;
}

/** A member of staff the office left out of the kiosk. */
export interface LeftOutStaff {
  id: string;
  name: string;
}
