import { AUDIT_EVENTS, type AuditSeverity } from '@/lib/audit/registry';
import { titleCase } from '@/lib/format';
import type { AuditAction } from '@/types/database';

/**
 * Reading the trail back.
 *
 * `registry.ts` is the WRITE side — the closed catalogue of what may be
 * recorded. This is the READ side: the same rows turned into words a
 * head teacher recognises. Nothing here is allowed to gate a write, and
 * nothing here may be `server-only` — the workspace is a client component.
 *
 * ── Why this file exists at all ───────────────────────────────────────────
 * `audit_logs.entity_type` is a TABLE NAME. The screen was printing it
 * `titleCase`d, so the trail read "Fee Adhoc Charges", "Class Subject
 * Teachers", "School Integration" — twenty-nine of them, alphabetical, in one
 * flat dropdown. That list is a schema diagram, not a filter: nobody arrives
 * at an audit screen asking "show me rows from `class_subject_teachers`". They
 * arrive asking "what did somebody do to the fees last week", and the only way
 * to answer that was to know which nine of the twenty-nine table names are
 * fee tables.
 *
 * So a type belongs to a MODULE, and the module is the filter you reach for
 * first — the record type narrows it afterwards. That is the Module /
 * Sub-module pair every school administrator already expects.
 *
 * ── Why unknown types still land somewhere ────────────────────────────────
 * Only 25 of the ~70 entity types in the codebase go through the registry;
 * the rest call `recordAudit()` directly, and new ones arrive with every
 * module. A map alone would silently file each new one under "Other" — so
 * the explicit map is backed by PREFIX rules, which is how `fee_` anything
 * lands in Fees on the day it is written rather than the day somebody
 * remembers to edit this file.
 */

export type AuditModuleKey =
  | 'students'
  | 'admissions'
  | 'staff'
  | 'academics'
  | 'attendance'
  | 'exams'
  | 'fees'
  | 'library'
  | 'health'
  | 'discipline'
  | 'front_office'
  | 'transport'
  | 'communication'
  | 'documents'
  | 'access'
  | 'settings'
  | 'other';

export interface AuditModuleDef {
  key: AuditModuleKey;
  label: string;
  /** One line under the module name in the picker — what it covers. */
  hint: string;
}

/**
 * The modules, in the order the navigation runs. `other` sorts last and is
 * deliberately not hidden: a type nobody has classified is still a change
 * somebody made, and an audit screen that quietly drops rows is worse than
 * one that files them awkwardly.
 */
export const AUDIT_MODULES: AuditModuleDef[] = [
  { key: 'students', label: 'Students', hint: 'Admissions roll, guardians, promotions' },
  { key: 'admissions', label: 'Admissions', hint: 'Enquiries, follow-ups, decisions' },
  { key: 'staff', label: 'Staff', hint: 'Employee records and service history' },
  { key: 'academics', label: 'Academics', hint: 'Classes, subjects, sessions, calendar' },
  { key: 'attendance', label: 'Attendance', hint: 'Registers and attendance settings' },
  { key: 'exams', label: 'Examinations', hint: 'Exams, marks, results, publication' },
  { key: 'fees', label: 'Fees', hint: 'Receipts, structures, refunds, gateways' },
  { key: 'library', label: 'Library', hint: 'Books, copies, loans, fines' },
  { key: 'health', label: 'Health', hint: 'Nurse visits, check-ups, immunisation' },
  { key: 'discipline', label: 'Discipline', hint: 'Incidents, actions, follow-ups' },
  { key: 'front_office', label: 'Front office', hint: 'Visitors, gate passes, enquiries' },
  { key: 'transport', label: 'Transport', hint: 'Routes, stops, vehicles, riders' },
  { key: 'communication', label: 'Communication', hint: 'Campaigns, alerts, messages' },
  { key: 'documents', label: 'Documents', hint: 'Templates, certificates, report cards' },
  { key: 'access', label: 'Access & roles', hint: 'Accounts, roles, permissions' },
  { key: 'settings', label: 'School settings', hint: 'Profile, integrations, configuration' },
  { key: 'other', label: 'Other', hint: 'Anything not yet classified' },
];

export const AUDIT_MODULE_LABELS: Record<AuditModuleKey, string> = Object.fromEntries(
  AUDIT_MODULES.map((module) => [module.key, module.label]),
) as Record<AuditModuleKey, string>;

/**
 * Types whose name does not give their module away.
 *
 * Every entry here is one the prefix rules below would file WRONGLY, not one
 * they would merely miss — `student_fee_wallets` is a fee record that starts
 * with `student_`, and `student_incidents` is a discipline record that does
 * the same. Types the prefixes already get right are left out on purpose, so
 * this map stays a list of exceptions rather than a second copy of the schema.
 */
const MODULE_BY_TYPE: Record<string, AuditModuleKey> = {
  guardian: 'students',
  guardians: 'students',
  sections: 'academics',
  subjects: 'academics',
  subject: 'academics',
  academic_sessions: 'academics',
  working_days: 'academics',
  calendar_event: 'academics',
  holidays: 'academics',
  grade_scale: 'exams',
  admission_enquiries: 'admissions',
  attendance: 'attendance',
  attendance_report_schedules: 'attendance',
  staff: 'staff',
  bank_account: 'fees',
  gateway_settlements: 'fees',
  nurse_visit: 'health',
  health_medicine: 'health',
  immunization_schedule: 'health',
  incident_follow_up: 'discipline',
  student_incidents: 'discipline',
  student_health_checkup: 'health',
  student_immunization: 'health',
  student_immunizations: 'health',
  student_fee_wallets: 'fees',
  communications: 'communication',
  document_template: 'documents',
  document_templates: 'documents',
  profiles: 'access',
  roles: 'access',
  role_permissions: 'access',
  school: 'settings',
  schools: 'settings',
  platform_integration: 'settings',
};

/** Checked in order, so `student_fee_wallets` never reaches the `student_` rule. */
const MODULE_BY_PREFIX: Array<[string, AuditModuleKey]> = [
  ['fee_', 'fees'],
  ['payment_', 'fees'],
  ['exam_', 'exams'],
  ['library_', 'library'],
  ['discipline_', 'discipline'],
  ['front_office_', 'front_office'],
  ['transport_', 'transport'],
  ['vehicle_', 'transport'],
  ['route_', 'transport'],
  ['message_', 'communication'],
  ['campaign_', 'communication'],
  ['alert_', 'communication'],
  ['class_', 'academics'],
  ['school_', 'settings'],
  ['student_', 'students'],
  ['staff_', 'staff'],
  ['admission_', 'admissions'],
  ['exam', 'exams'],
  ['student', 'students'],
];

/** Which module a recorded change belongs to. Never throws, never returns null. */
export function auditModule(entityType: string): AuditModuleKey {
  const type = entityType.toLowerCase();
  const exact = MODULE_BY_TYPE[type];
  if (exact) return exact;

  for (const [prefix, module] of MODULE_BY_PREFIX) {
    if (type.startsWith(prefix)) return module;
  }

  return 'other';
}

/**
 * The record type, said in English and in the singular.
 *
 * A trail line reads "Receipt · cancelled", not "Fee Receipts · cancelled" —
 * one row is one record, and the plural table name makes every line sound like
 * a bulk operation. The map below carries the names `titleCase` alone gets
 * wrong; everything else is de-pluralised and de-underscored mechanically.
 */
const TYPE_LABELS: Record<string, string> = {
  students: 'Student',
  student: 'Student',
  guardian: 'Guardian',
  admission_enquiries: 'Admission enquiry',
  staff: 'Staff member',
  profiles: 'User account',
  roles: 'Role',
  role_permissions: 'Role permissions',
  sections: 'Section',
  subjects: 'Subject',
  class_subjects: 'Class subject',
  class_subject: 'Class subject',
  class_subject_teachers: 'Subject teacher',
  academic_sessions: 'Academic session',
  calendar_event: 'Calendar event',
  working_days: 'Working days',
  attendance: 'Attendance',
  attendance_report_schedules: 'Attendance report schedule',
  exam: 'Exam',
  exam_marks: 'Exam marks',
  exam_mark_batch: 'Mark entry batch',
  exam_publication: 'Result publication',
  exam_result_run: 'Result run',
  exam_remark: 'Report card remark',
  grade_scale: 'Grading scale',
  fee_receipts: 'Fee receipt',
  fee_structures: 'Fee structure',
  fee_concessions: 'Fee concession',
  fee_waivers: 'Fee waiver',
  fee_refunds: 'Fee refund',
  fee_adhoc_charges: 'Adhoc charge',
  fee_payment_order: 'Online payment order',
  gateway_settlements: 'Gateway settlement',
  payment_gateway: 'Payment gateway',
  payment_linked_account: 'Linked account',
  bank_account: 'Bank account',
  student_fee_wallets: 'Student wallet',
  library_books: 'Library book',
  library_book_copies: 'Book copy',
  library_members: 'Library member',
  library_loans: 'Book loan',
  library_reservations: 'Book reservation',
  library_fine_waivers: 'Library fine waiver',
  library_purchase_requests: 'Purchase request',
  library_stock_verification_sessions: 'Stock verification',
  nurse_visit: 'Nurse visit',
  health_medicine: 'Medicine',
  student_health_checkup: 'Health check-up',
  immunization_schedule: 'Immunisation schedule',
  student_immunization: 'Immunisation record',
  student_immunizations: 'Immunisation record',
  discipline_incident: 'Discipline incident',
  discipline_incident_action: 'Disciplinary action',
  discipline_incident_type: 'Incident type',
  discipline_settings: 'Discipline settings',
  incident_follow_up: 'Incident follow-up',
  student_incidents: 'Student incident',
  front_office_visitor: 'Visitor',
  front_office_visitor_log: 'Visitor entry',
  front_office_gate_pass: 'Gate pass',
  front_office_enquiry: 'Front office enquiry',
  front_office_blacklist: 'Blacklist entry',
  front_office_settings: 'Front office settings',
  communications: 'Communication',
  document_template: 'Document template',
  school: 'School profile',
  schools: 'School profile',
  school_settings: 'School settings',
  school_integration: 'Integration',
  school_integrations: 'Integration',
  platform_integration: 'Platform integration',
};

export function auditTypeLabel(entityType: string): string {
  const known = TYPE_LABELS[entityType.toLowerCase()];
  if (known) return known;

  // `settings` and `address` are not plurals; stripping the `s` off either
  // produces a word ("setting", "addres") that reads as a typo in a column
  // somebody is meant to trust.
  const words = entityType.replace(/_/g, ' ');
  const singular = /(?:ss|us|settings|status)$/i.test(words)
    ? words
    : words.replace(/ies$/i, 'y').replace(/s$/i, '');
  return titleCase(singular);
}

/* ── The verbs ────────────────────────────────────────────────────────────
   Past tense, because a trail is a list of things that HAVE happened.
   "Update" as a column value reads as a pending instruction. */
export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  create: 'Created',
  update: 'Updated',
  delete: 'Deleted',
  restore: 'Restored',
  approve: 'Approved',
  reject: 'Rejected',
  submit: 'Submitted',
  lock: 'Locked',
  unlock: 'Unlocked',
  publish: 'Published',
  unpublish: 'Unpublished',
};

export const AUDIT_ACTIONS = Object.keys(AUDIT_ACTION_LABELS) as AuditAction[];

/**
 * Acts that remove something, reverse a decision, or take a record back out of
 * everybody's hands. These are the ones an auditor opens the screen to find,
 * and they are what the "Reversals & removals" filter and figure both count.
 */
export const REVERSING_ACTIONS: AuditAction[] = ['delete', 'reject', 'unpublish', 'unlock'];

/**
 * How loudly to treat a row.
 *
 * Derived from the write-side registry where the pair is registered — so
 * "Student removed" is `high` here because it is `high` there, and the two can
 * never drift. Where it is not (the ~45 types that still call `recordAudit()`
 * directly), the ACTION decides, which is a coarser answer but never a wrong
 * one: a delete is serious whatever table it happened to.
 */
const SEVERITY_RANK: Record<AuditSeverity, number> = {
  info: 0,
  notice: 1,
  high: 2,
  critical: 3,
};

const REGISTERED_SEVERITY = (() => {
  const map = new Map<string, AuditSeverity>();
  for (const def of Object.values(AUDIT_EVENTS)) {
    const key = `${def.entityType}:${def.action}`;
    const held = map.get(key);
    // Two registered events can share a table and a verb — `student.updated`
    // and `student.promoted` are both `students:update`. The trail row cannot
    // tell them apart, so the louder of the two is what it is shown as:
    // under-stating a change on an audit screen is the failure that matters.
    if (!held || SEVERITY_RANK[def.severity] > SEVERITY_RANK[held]) map.set(key, def.severity);
  }
  return map;
})();

export function auditSeverity(entityType: string, action: AuditAction): AuditSeverity {
  const registered = REGISTERED_SEVERITY.get(`${entityType}:${action}`);
  if (registered) return registered;

  if (action === 'delete') return 'high';
  if (REVERSING_ACTIONS.includes(action)) return 'notice';
  if (action === 'approve' || action === 'publish' || action === 'restore') return 'notice';
  return 'info';
}

export const SEVERITY_LABELS: Record<AuditSeverity, string> = {
  info: 'Routine',
  notice: 'Notable',
  high: 'Significant',
  critical: 'Critical',
};
