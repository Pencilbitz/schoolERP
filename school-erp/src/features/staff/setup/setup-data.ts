import {
  buildStaffReadiness,
  type DesignSummary,
  type StaffReadinessInput,
  type StaffReadinessStep,
} from './readiness';

/**
 * Everything the staff setup screens are built from, as one value.
 *
 * The workspace at Settings → Staff and the guided walk on its own route are
 * handed the same object, so the two can never show a school two different
 * states of itself. Same arrangement as admission's and students'.
 */

export interface StaffSetupData {
  departmentCount: number;
  designationCount: number;
  groupCount: number;

  activeStaff: number;
  missingDepartment: number;
  missingDesignation: number;
  missingEmployeeNo: number;
  withReportingHead: number;
  withLogin: number;

  layoutCustomised: boolean;
  customFieldCount: number;

  leaveTypeCount: number;
  leaveGrantCount: number;
  leaveCoveredAll: boolean;
  leaveNamedTargets: number;
  leaveChainCount: number;

  idCards: DesignSummary;
  letters: DesignSummary;

  /** Who this school routes a resignation to, by name. */
  exitApprovers: string[];
  remarkCategoryCount: number;

  canEdit: boolean;
}

/**
 * Where this school stands, derived from the payload alone.
 *
 * Pure, so the checklist on one route and the rail on the other are the same
 * eight answers — computed twice, never disagreeing.
 */
export function readinessFor(data: StaffSetupData): StaffReadinessStep[] {
  const input: StaffReadinessInput = {
    departmentCount: data.departmentCount,
    designationCount: data.designationCount,
    groupCount: data.groupCount,
    activeStaff: data.activeStaff,
    missingDepartment: data.missingDepartment,
    missingDesignation: data.missingDesignation,
    missingEmployeeNo: data.missingEmployeeNo,
    layoutCustomised: data.layoutCustomised,
    customFieldCount: data.customFieldCount,
    withReportingHead: data.withReportingHead,
    leaveTypeCount: data.leaveTypeCount,
    leaveGrantCount: data.leaveGrantCount,
    leaveCoveredAll: data.leaveCoveredAll,
    leaveNamedTargets: data.leaveNamedTargets,
    leaveChainCount: data.leaveChainCount,
    idCards: data.idCards,
    letters: data.letters,
    exitApproverCount: data.exitApprovers.length,
    remarkCategoryCount: data.remarkCategoryCount,
  };

  return buildStaffReadiness(input);
}
