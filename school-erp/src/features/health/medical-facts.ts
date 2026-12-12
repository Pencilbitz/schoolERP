import { STUDENT_DETAIL_SECTIONS, type DetailField } from '@/features/students/fields';

/**
 * The child's standing medical facts, read from one list.
 *
 * ── Why this file exists ────────────────────────────────────────────────────
 * A blood group and an allergy are asked in four places — the admission
 * enquiry, the application form, the student's Record tab, and a medical
 * camp's bulk upload — and read in four more: the student's Health tab, the
 * Health workspace, the health reports, and the attendance screen's allergy
 * flag. Every one of those spelt the fact out for itself, as a label beside a
 * `details` key, so "Conditions" on one screen and "Medical conditions" on
 * another were the same answer under two names, and a key typed slightly wrong
 * on a reader simply showed nothing rather than failing.
 *
 * The labels below are not written here. They are read out of the `medical`
 * section of `STUDENT_DETAIL_SECTIONS` — the same list the admission form and
 * the student form build their inputs from — so a school renaming "Allergies"
 * renames it on the form, on the health tab and in the workspace at once, and
 * a field added to that section is a field this module already knows.
 *
 * ── Where the values come from ──────────────────────────────────────────────
 * `blood_group` is a real column on `students`; everything else lives in the
 * `details` JSONB bag. That split is not an accident and must not be smoothed
 * over: the column has readers (ID cards, reports, the parent portal) and the
 * bag does not. `confirm_admission()` (0251) copies the enquiry's whole
 * `details` bag onto the student and lifts `details.blood_group` into the
 * column, which is why a fact typed at admission is the same fact on the
 * record, under the same key, without anybody re-typing it.
 *
 * Height and weight are deliberately absent — they are measurements on a date
 * and live in `student_health_checkups`. See `students/health-panel.tsx`.
 */

/** Client-safe: data and pure functions only. Both server panels and the
 *  student file's client panel read from here. */

export interface MedicalFact {
  key: string;
  label: string;
  value: string | null;
  /**
   * True for the facts somebody needs in the thirty seconds after a child is
   * hurt, without reading a history. These are the ones surfaced as a badge
   * wherever the child is merely listed.
   */
  critical: boolean;
}

/** The row a fact can be read out of — a student record, or any select over it. */
export interface MedicalFactSource {
  blood_group?: string | null;
  details?: unknown;
}

/**
 * The three answers that change what a first-aider does.
 *
 * Not the doctor's phone number, which is a call made afterwards, and not the
 * insurance policy, which is a call made the next day.
 */
export const CRITICAL_MEDICAL_KEYS = ['blood_group', 'allergies', 'medical_conditions'] as const;

/**
 * The Medical section's fields as declared — key, label, type and any options.
 *
 * Exported so the clinic's edit dialog can BUILD itself from the same
 * declaration the student Record tab renders, rather than hand-listing eleven
 * inputs that would then have to be kept in step by hand. A school adding a
 * question to that section gets it in both places.
 */
export const MEDICAL_FIELDS: DetailField[] =
  STUDENT_DETAIL_SECTIONS.find((section) => section.id === 'medical')?.fields ?? [];

/** The `details` keys of the shared Medical section, in the order it asks them. */
export const MEDICAL_DETAIL_KEYS: string[] = MEDICAL_FIELDS.map((field) => field.key);

const MEDICAL_LABELS: Record<string, string> = Object.fromEntries(
  MEDICAL_FIELDS.map((field) => [field.key, field.label]),
);

/**
 * `yes`/`no` stored as text, because an unset field is the honest third value.
 * See the note on those keys in `students/fields.ts`.
 */
const YES_NO_KEYS = new Set([
  'learning_disability',
  'serious_disease',
  'disciplinary_issues',
  'special_needs',
]);

function detailValue(details: unknown, key: string): string | null {
  if (!details || typeof details !== 'object') return null;
  const raw = (details as Record<string, unknown>)[key];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Every standing medical fact on a student, answered or not.
 *
 * A `null` value means "not asked", which is a different thing from "no" and is
 * shown as such — a blank allergy box is not a child with no allergies.
 */
export function readMedicalFacts(student: MedicalFactSource): MedicalFact[] {
  const facts: MedicalFact[] = [
    {
      key: 'blood_group',
      label: 'Blood group',
      value: student.blood_group?.trim() || null,
      critical: true,
    },
  ];

  for (const key of MEDICAL_DETAIL_KEYS) {
    const raw = detailValue(student.details, key);
    // A "no" on a yes/no question is an answer worth keeping, but it is not a
    // fact to hang on a badge, so only "yes" survives into a critical slot.
    const value = YES_NO_KEYS.has(key) ? (raw ? (raw === 'yes' ? 'Yes' : 'No') : null) : raw;

    facts.push({
      key,
      label: MEDICAL_LABELS[key] ?? key,
      value,
      critical: (CRITICAL_MEDICAL_KEYS as readonly string[]).includes(key),
    });
  }

  return facts;
}

/** Only the facts somebody actually answered. */
export function answeredMedicalFacts(student: MedicalFactSource): MedicalFact[] {
  return readMedicalFacts(student).filter((fact) => fact.value);
}

/**
 * The short line shown beside a child's name in a list — "O+ · Peanuts".
 *
 * Returns null when nothing critical is on file, so a caller can tell the
 * difference between a child with no alerts and a child nobody has asked.
 */
export function medicalAlertSummary(student: MedicalFactSource): string | null {
  const alerts = readMedicalFacts(student).filter((fact) => fact.critical && fact.value);
  return alerts.length ? alerts.map((fact) => fact.value).join(' · ') : null;
}

/** Whether a child has an allergy or a standing condition recorded. */
export function hasMedicalAlert(student: MedicalFactSource): boolean {
  return Boolean(detailValue(student.details, 'allergies') || detailValue(student.details, 'medical_conditions'));
}
