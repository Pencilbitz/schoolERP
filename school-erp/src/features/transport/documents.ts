/**
 * Transport compliance documents — the words, and the arithmetic of "due".
 *
 * Both the vehicle list (a health chip per bus) and the vehicle detail screen
 * (a table of certificates) have to answer the same question — is this paper
 * in order today — and they must answer it identically, or a bus reads green
 * on one screen and amber on the next.
 *
 * The stored `status` column is not consulted here, for the reason
 * `dashboard-analytics.ts` already gives: it is written at save time and goes
 * stale the morning a certificate lapses. Everything below is computed from
 * `expiry_date` against today.
 */

/** What a school calls each certificate, on screen. */
export const VEHICLE_DOCUMENT_TYPES = [
  { value: 'rc', label: 'Registration Certificate (RC)' },
  { value: 'insurance', label: 'Vehicle Insurance' },
  { value: 'fitness', label: 'Fitness Certificate' },
  { value: 'pollution', label: 'Pollution Under Control (PUC)' },
  { value: 'route_permit', label: 'Route Permit' },
  { value: 'road_tax', label: 'Road Tax Receipt' },
] as const;

export const DRIVER_DOCUMENT_TYPES = [
  { value: 'driving_license', label: 'Driving Licence' },
  { value: 'police_verification', label: 'Police Verification' },
  { value: 'medical_fitness', label: 'Medical Fitness' },
] as const;

export const DOCUMENT_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  [...VEHICLE_DOCUMENT_TYPES, ...DRIVER_DOCUMENT_TYPES].map((t) => [t.value, t.label]),
);

/**
 * How much notice each renewal wants by default.
 *
 * Not one number for all six: an insurance renewal is a phone call and a
 * transfer, a fitness certificate means booking an inspection slot at the RTO
 * and being told to come back. The defaults are the lead time the renewal
 * actually takes, and the form lets the office override any of them.
 */
export const DEFAULT_REMINDER_DAYS: Record<string, number> = {
  rc: 30,
  insurance: 30,
  fitness: 60,
  pollution: 15,
  route_permit: 45,
  road_tax: 30,
  driving_license: 45,
  police_verification: 30,
  medical_fitness: 30,
};

export type DocumentBand = 'valid' | 'expiring_soon' | 'expired' | 'missing';

export interface DocumentHealth {
  band: DocumentBand;
  /** Negative once the certificate has lapsed. */
  daysLeft: number;
  /** The day the office starts being nudged: expiry minus the lead time. */
  remindFrom: string;
  /** One line, said the way a clerk would say it. */
  label: string;
}

const DAY = 86_400_000;

/** Midnight today, so "expires today" is 0 days and not −0.4. */
function startOfToday(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function parseDay(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).getTime();
}

/**
 * A `yyyy-mm-dd` written from LOCAL calendar fields.
 *
 * Not `toISOString().slice(0, 10)`. This app runs at UTC+5:30, where a local
 * midnight serialises to the previous day in UTC — which is how a reminder due
 * on 18 August comes back reading 17 August. Every date this module hands to a
 * form or a query goes through here.
 */
export function toIsoDate(value: Date | number): string {
  const d = typeof value === 'number' ? new Date(value) : value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const toIso = toIsoDate;

/** Today, as the calendar on the wall has it. */
export function todayIso(): string {
  return toIsoDate(new Date());
}

/** `iso` shifted by whole days, staying on local calendar days throughout. */
export function shiftIsoDate(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const at = new Date(y, (m ?? 1) - 1, d ?? 1);
  at.setDate(at.getDate() + days);
  return toIsoDate(at);
}

/**
 * The band a document is in today, mirroring `public.transport_document_band`.
 *
 * Kept in step with the SQL deliberately: the screen must not disagree with
 * the reminder sweep about which certificates are loud.
 */
export function documentHealth(expiryDate: string, reminderDays = 30): DocumentHealth {
  const lead = Number.isFinite(reminderDays) ? Math.max(0, reminderDays) : 30;
  const expiry = parseDay(expiryDate);
  const daysLeft = Math.round((expiry - startOfToday()) / DAY);
  const remindFrom = toIso(expiry - lead * DAY);

  if (daysLeft < 0) {
    const overdue = Math.abs(daysLeft);
    return {
      band: 'expired',
      daysLeft,
      remindFrom,
      label: overdue === 1 ? 'Expired yesterday' : `Expired ${overdue} days ago`,
    };
  }

  if (daysLeft <= lead) {
    return {
      band: 'expiring_soon',
      daysLeft,
      remindFrom,
      label:
        daysLeft === 0
          ? 'Expires today'
          : daysLeft === 1
            ? 'Expires tomorrow'
            : `${daysLeft} days left`,
    };
  }

  return { band: 'valid', daysLeft, remindFrom, label: `${daysLeft} days left` };
}

/** Badge classes per band, so the two screens tint identically. */
export const BAND_STYLES: Record<DocumentBand, string> = {
  valid: 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25',
  expiring_soon: 'text-amber-700 dark:text-amber-400 bg-amber-500/10 border-amber-500/25',
  expired: 'text-destructive bg-destructive/10 border-destructive/25',
  missing: 'text-muted-foreground bg-muted/40 border-border',
};

export const BAND_LABELS: Record<DocumentBand, string> = {
  valid: 'Valid',
  expiring_soon: 'Renew soon',
  expired: 'Expired',
  missing: 'Not on file',
};

/**
 * The worst band across a bus's papers — what the list column shows.
 *
 * A vehicle with no documents at all is `missing`, not `valid`: an empty file
 * is not a clean file, and showing green for it is exactly the reassurance
 * that gets a bus out of the gate uninsured.
 */
export function worstBand(
  docs: Array<{ expiry_date: string; reminder_days?: number | null }>,
): DocumentBand {
  if (docs.length === 0) return 'missing';
  let worst: DocumentBand = 'valid';
  for (const doc of docs) {
    const { band } = documentHealth(doc.expiry_date, doc.reminder_days ?? 30);
    if (band === 'expired') return 'expired';
    if (band === 'expiring_soon') worst = 'expiring_soon';
  }
  return worst;
}

/** "2.4 MB" — for a row that has to say how big the scan is. */
export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What the file input accepts, and what the bucket's mime list allows. */
export const DOCUMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp';
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
