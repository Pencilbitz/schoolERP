export interface ClassItem {
  id: string;
  name: string;
}

export interface FeeScheduleInstallmentDetail {
  id: string;
  scheduleId: string;
  seq: number;
  name: string;
  dueStartDate?: string;
  dueEndDate?: string;
}

export interface FeeScheduleDetail {
  id: string;
  name: string;
  code?: string;
  mappedClassIds?: string[];
  installments: FeeScheduleInstallmentDetail[];
}

/** classId -> installmentId -> amount, for one stop. */
export type StopPricing = Record<string, Record<string, number>>;

/** stopId -> its class/instalment price grid. */
export type AllStopPricing = Record<string, StopPricing>;

export interface MatrixDataResult {
  classes: ClassItem[];
  schedules: FeeScheduleDetail[];
  savedMappings: Record<string, Record<string, string[]>>; // classId -> scheduleId -> selected installmentIds array
  /**
   * Every stop's saved grid, in one payload. The fee page needs to mark which
   * stops are priced before you open any of them, and a request per stop would
   * be a request per row.
   */
  allStopPricing?: AllStopPricing;
}

export interface TransportFeeSettingsData {
  feeName: string;
  displayName: string;
  feeCode: string;
  isActive: boolean;
  enableFeeDues: boolean;
  enableDifferentialFee: boolean;
  enableCategoryFilter: boolean;
  showInParentLogin: boolean;
  allowParentPayment: boolean;
  pickupDropLogic: 'average' | 'maximum';
  oneWayFeePercentage: number;
  class_schedule_mappings?: Record<string, Record<string, string[]>>; // classId -> scheduleId -> selected installmentIds
}

export interface CentralFeeScheduleItem {
  id: string;
  seq: number;
  name: string;
  dueDate: string;
  amount: number;
  percentage: number;
}

export interface CentralFeeScheduleData {
  scheduleId: string | null;
  scheduleName: string;
  academicYear: string;
  totalFee: number;
  installmentCount: number;
  status: 'active' | 'not_configured';
  installments: CentralFeeScheduleItem[];
}

export const DEFAULT_TRANSPORT_FEE_SETTINGS: TransportFeeSettingsData = {
  feeName: 'Transport fee',
  displayName: 'Transport fee',
  feeCode: 'FD',
  isActive: true,
  enableFeeDues: true,
  enableDifferentialFee: true,
  enableCategoryFilter: false,
  showInParentLogin: true,
  allowParentPayment: true,
  pickupDropLogic: 'maximum',
  oneWayFeePercentage: 60,
  class_schedule_mappings: {},
};
