import {
  buildFeeReadiness,
  type DesignSummary,
  type FeeReadinessInput,
  type FeeReadinessStep,
} from './readiness';

/**
 * Everything the guided fee setup is built from, as one value.
 *
 * Same arrangement as admission's, students', staff's and accounts': one
 * server payload, and a pure function over it. The wizard's rail, the panel
 * inside each step and the score in the header are three readings of this one
 * object, so none of them can disagree with the others about what a school has.
 */

export interface FeeSetupData {
  /** The year all of this is filed under, for the heading to name. */
  sessionName: string | null;
  sessionId: string | null;
  /** True when a past year is selected — every fee write is refused then. */
  yearClosed: boolean;

  headCount: number;
  mandatoryHeads: number;
  optionalHeads: number;
  adhocHeads: number;
  headsWithoutLedger: number;
  ledgerCount: number;

  categoryCount: number;

  scheduleCount: number;
  installmentCount: number;

  structureCount: number;
  pricedLines: number;
  classCount: number;
  coveredClasses: number;

  activeStudents: number;
  allocatedStudents: number;

  concessionCount: number;
  /** Thresholds above which a discount needs a second signature. */
  approvalBands: number;

  fineCount: number;
  activeFines: number;

  hasSettingsRow: boolean;
  modeCount: number;
  modeLabels: string[];
  collectionLocked: boolean;
  lockReason: string;
  bankCount: number;
  needsBank: boolean;

  sequenceCount: number;
  hasDefaultSequence: boolean;

  receipts: DesignSummary;
  /** The other five fee printables, counted together for the last step's note. */
  otherPrintables: DesignSummary;

  canEdit: boolean;
}

/**
 * Where this school stands, derived from the payload alone.
 *
 * Pure, so the rail on the guide and any checklist that later renders the same
 * steps are the same ten answers — computed twice, never disagreeing.
 */
export function readinessFor(data: FeeSetupData): FeeReadinessStep[] {
  const input: FeeReadinessInput = {
    sessionName: data.sessionName,
    headCount: data.headCount,
    mandatoryHeads: data.mandatoryHeads,
    optionalHeads: data.optionalHeads,
    adhocHeads: data.adhocHeads,
    headsWithoutLedger: data.headsWithoutLedger,
    ledgerCount: data.ledgerCount,
    categoryCount: data.categoryCount,
    scheduleCount: data.scheduleCount,
    installmentCount: data.installmentCount,
    structureCount: data.structureCount,
    pricedLines: data.pricedLines,
    classCount: data.classCount,
    coveredClasses: data.coveredClasses,
    activeStudents: data.activeStudents,
    allocatedStudents: data.allocatedStudents,
    concessionCount: data.concessionCount,
    fineCount: data.fineCount,
    activeFines: data.activeFines,
    hasSettingsRow: data.hasSettingsRow,
    modeCount: data.modeCount,
    collectionLocked: data.collectionLocked,
    lockReason: data.lockReason,
    bankCount: data.bankCount,
    needsBank: data.needsBank,
    sequenceCount: data.sequenceCount,
    hasDefaultSequence: data.hasDefaultSequence,
    receipts: data.receipts,
  };

  return buildFeeReadiness(input);
}
