import type {
  AdmissionDocumentRow,
  AdmissionExamRuleRow,
  AdmissionExamSubjectRow,
  AdmissionSettingsRow,
  AdmissionStage,
  AdmissionValidations,
} from '@/types/database';

import type { ClassRow, CriteriaRow } from './age-criteria-editor';
import type { AdmissionOptions } from './options-card';
import { buildReadiness, type ReadinessStep } from './readiness';
import type { ScopeClass, ScopeSession } from './scope-card';

/**
 * Everything the admission setup screens are built from, as one value.
 *
 * ── Why one object and not seventeen props ─────────────────────────────────
 * Two pages render these cards now — the tabbed workspace and the guided setup
 * that lives on its own route — and each of them would otherwise have to accept
 * and forward the same seventeen props. A prop added to a card would then be a
 * four-file change, and the day somebody forgot the second page is the day the
 * two screens start configuring different things.
 *
 * So the page loads it, hands it over whole, and both surfaces read the same
 * shape. `readinessFor` derives the checklist from exactly this and nothing
 * else, which is what lets the wizard's rail and the workspace's checklist
 * agree without either of them knowing the other exists.
 */

export interface AgeCriteriaData {
  classes: ClassRow[];
  initial: Record<string, CriteriaRow>;
  mode: 'dob' | 'age';
  reference: 'today' | 'date';
  referenceDate: string;
  /** The server's day, `yyyy-MM-dd`. See the note on `AgeCriteriaEditor`. */
  today: string;
}

export interface AdmissionSetupData {
  settings: AdmissionSettingsRow | null;
  skipped: AdmissionStage[];
  directEntry: boolean;
  options: AdmissionOptions;
  validations: AdmissionValidations;
  sessions: ScopeSession[];
  classes: ScopeClass[];
  /** The school's boards, primary first (0226). Groups the class list. */
  boards: string[];
  schoolCode: string;
  subdomain: string | null;
  ageCriteria: AgeCriteriaData;
  documents: AdmissionDocumentRow[];
  documentClassNames: string[];
  examSubjects: AdmissionExamSubjectRow[];
  examRules: AdmissionExamRuleRow[];
  examClassNames: string[];
  /** Classes priced for the session taking admissions — read only, for the checklist. */
  feeClassCount: number;
  feeDefined: boolean;
  canEdit: boolean;
}

/** The session this school is admitting into, or null if none is flagged. */
export function admissionSessionOf(data: AdmissionSetupData) {
  return data.sessions.find((session) => session.admission_enabled) ?? null;
}

/** Classes with seats, counted only inside a session that is actually open. */
export function openClassCount(data: AdmissionSetupData) {
  const openSessionIds = new Set(
    data.sessions.filter((session) => session.admission_enabled).map((session) => session.id),
  );
  return data.classes.filter(
    (record) => record.admission_open && openSessionIds.has(record.academic_session_id),
  ).length;
}

/**
 * Where this school stands, derived from the payload alone.
 *
 * Pure, so the checklist on one route and the rail on the other are the same
 * seven answers — computed twice, never disagreeing.
 */
export function readinessFor(data: AdmissionSetupData): ReadinessStep[] {
  const closesOn = data.settings?.portal_closes_on ?? null;

  return buildReadiness({
    hasSettingsRow: data.settings !== null,
    skipped: data.skipped,
    validations: data.validations,
    openSessions: data.sessions
      .filter((session) => session.admission_enabled)
      .map((session) => session.name),
    openClasses: openClassCount(data),
    ageClassCount: data.ageCriteria.classes.length,
    // A class counts as set when it carries any bound, not when the row exists:
    // `saveAgeCriteria` writes a row per class and blanking the fields leaves an
    // empty one behind, which a row-count would call done.
    ageClassesSet: data.ageCriteria.classes.filter((klass) => {
      const row = data.ageCriteria.initial[klass.id];
      return Boolean(row && (row.dob_from || row.dob_to || row.min_age || row.max_age));
    }).length,
    ageEnforced: data.options.age_criteria === true,
    documentCount: data.documents.length,
    examClassCount: new Set(data.examSubjects.map((subject) => subject.class_name)).size,
    examPaperCount: data.examSubjects.length,
    feeClassCount: data.feeClassCount,
    feeDefined: data.feeDefined,
    portalEnabled: Boolean(data.settings?.portal_enabled),
    portalExpired: Boolean(closesOn && closesOn < new Date().toISOString().slice(0, 10)),
  });
}
