import type { ApproverCandidate } from '@/features/access/approval-actions';
import type { EscalationRule } from '@/features/discipline/schema';
import type { StudentDocumentTypeRow } from '@/types/database';

import {
  buildStudentReadiness,
  type StudentReadinessInput,
  type StudentReadinessStep,
  type DesignSummary,
} from './readiness';

/**
 * Everything the student setup screens are built from, as one value.
 *
 * ── Why one object and not twenty props ────────────────────────────────────
 * Two pages render these cards — the workspace at Settings → Students and the
 * guided walk on its own route — and each of them would otherwise have to
 * accept and forward the same twenty props. A prop added to a card would then
 * be a four-file change, and the day somebody forgot the second page is the day
 * the two screens start configuring different things.
 *
 * So the page loads it, hands it over whole, and both surfaces read the same
 * shape. `readinessFor` derives the checklist from exactly this and nothing
 * else, which is what lets the wizard's rail and the workspace's checklist
 * agree without either of them knowing the other exists. It is the same
 * arrangement `features/admission/setup/setup-data.ts` uses, deliberately.
 */

export interface StudentSetupData {
  classCount: number;
  sectionCount: number;
  studentCount: number;
  /** Class names, for the document checklist's class scoping. */
  classNames: string[];

  layoutCustomised: boolean;
  customFieldCount: number;

  documents: StudentDocumentTypeRow[];

  idCards: DesignSummary;
  letters: DesignSummary;
  transferCertificates: DesignSummary;

  exitApprovalRequired: boolean;
  /** Who this school routes exits to, by name — for the readiness check. */
  exitApprovers: string[];
  /** The `student_exit` route, for the approver picker on the exits step. */
  exitRoute: {
    named: string[];
    candidates: ApproverCandidate[];
    stranded: { id: string; name: string }[];
  };
  /** Naming the approver needs the settings grant as well as `canEdit`. */
  canEditExitRoute: boolean;

  discipline: {
    escalation_rules: EscalationRule[];
    principal_review_role_id: string | null;
    notify_reporter_on_status_change: boolean;
    notify_on_escalation: boolean;
  };
  roles: { id: string; name: string }[];
  incidentTypeCount: number;
  activeIncidentTypeCount: number;

  /**
   * Whether the caller may change any of this.
   *
   * One flag rather than one per card: every screen these cards came from asks
   * the same grant (`students`), and a page that let somebody edit four of
   * seven steps would be a worse answer than one that says plainly it is
   * read-only.
   */
  canEdit: boolean;
}

/**
 * Where this school stands, derived from the payload alone.
 *
 * Pure, so the checklist on one route and the rail on the other are the same
 * seven answers — computed twice, never disagreeing.
 */
export function readinessFor(data: StudentSetupData): StudentReadinessStep[] {
  const input: StudentReadinessInput = {
    classCount: data.classCount,
    sectionCount: data.sectionCount,
    studentCount: data.studentCount,
    layoutCustomised: data.layoutCustomised,
    customFieldCount: data.customFieldCount,
    documentCount: data.documents.length,
    requiredDocumentCount: data.documents.filter((row) => row.is_required).length,
    idCards: data.idCards,
    letters: data.letters,
    transferCertificates: data.transferCertificates,
    exitApprovalRequired: data.exitApprovalRequired,
    exitApproverCount: data.exitApprovers.length,
    incidentTypeCount: data.incidentTypeCount,
    activeIncidentTypeCount: data.activeIncidentTypeCount,
    escalationRuleCount: data.discipline.escalation_rules.length,
    hasPrincipalReviewRole: Boolean(data.discipline.principal_review_role_id),
  };

  return buildStudentReadiness(input);
}
