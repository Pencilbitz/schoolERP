/**
 * The audit event catalogue.
 *
 * ADR-I8: every mutation goes through one audited wrapper, and no feature
 * writes to the trail directly. "Every action must log" fails the moment
 * logging is opt-in, so the event key is a member of a closed union — an
 * unregistered event does not compile, and `scripts/ci/audit-coverage.mjs`
 * catches the inverse (a registered event nothing emits, or a mutating action
 * with no audit spec).
 *
 * Shared by both runtimes: no `server-only`, no import from a `'use server'`
 * module. Keys are dotted and stable; they become `iam.audit_events.event_key`
 * when migration I11 lands, and nothing here changes at that point — which is
 * the reason the registry exists before the storage does.
 *
 * See docs/architecture/iam/15-audit-logs.md §7 and §12.
 */

import type { AuditAction } from '@/types/database';

/** How loudly a reader should treat the event. Mirrors `audit_events.severity`. */
export type AuditSeverity = 'info' | 'notice' | 'high' | 'critical';

/** Retention class. Statutory records are seven years; operational is two. */
export type AuditRetentionClass = 'security' | 'permission' | 'hr' | 'operational' | 'read';

export interface AuditEventDef {
  /** The verb stored on the row. Maps to the existing `audit_logs.action`. */
  action: AuditAction;
  /** Table or domain object the event concerns, e.g. `students`. */
  entityType: string;
  /** Rendered in the trail. Kept short and past-tense: "Student admitted". */
  label: string;
  severity: AuditSeverity;
  retention: AuditRetentionClass;
  /**
   * Blocks the mutation until a reason of at least 10 characters is supplied.
   * Reserved for acts that affect another person's access, money, or a
   * statutory record — the ones an auditor asks "why?" about.
   */
  requiresReason?: boolean;
}

/**
 * The catalogue.
 *
 * Deliberately covers only what the app mutates today. Modules M1–M17 add their
 * own events as they are built; each arrives with its module, not speculatively
 * here, because an event nobody emits is indistinguishable from a broken write
 * path (M16 §17, the coverage report).
 */
export const AUDIT_EVENTS = {
  /* ---- Students ---------------------------------------------------------- */
  'student.created':  { action: 'create', entityType: 'students', label: 'Student added',    severity: 'notice', retention: 'operational' },
  'student.updated':  { action: 'update', entityType: 'students', label: 'Student updated',  severity: 'info',   retention: 'operational' },
  'student.deleted':  { action: 'delete', entityType: 'students', label: 'Student removed',  severity: 'high',   retention: 'operational', requiresReason: true },
  'student.promoted': { action: 'update', entityType: 'students', label: 'Student promoted', severity: 'notice', retention: 'operational' },

  /* ---- Admissions -------------------------------------------------------- */
  'enquiry.created':  { action: 'create', entityType: 'admission_enquiries', label: 'Enquiry created',  severity: 'info',   retention: 'operational' },
  'enquiry.updated':  { action: 'update', entityType: 'admission_enquiries', label: 'Enquiry updated',  severity: 'info',   retention: 'operational' },
  'enquiry.approved': { action: 'approve', entityType: 'admission_enquiries', label: 'Admission approved', severity: 'high', retention: 'operational' },
  'enquiry.rejected': { action: 'reject', entityType: 'admission_enquiries', label: 'Admission rejected', severity: 'high', retention: 'operational', requiresReason: true },
  // A deleted enquiry leaves nothing behind: its follow-ups, documents and
  // stage history are all `on delete cascade`. This row is the only surviving
  // record that the applicant was ever here, which is why it carries a reason
  // and why the Deleted Entries report reads from the trail rather than from a
  // table of its own.
  'enquiry.deleted':  { action: 'delete', entityType: 'admission_enquiries', label: 'Enquiry deleted',  severity: 'high',   retention: 'operational', requiresReason: true },

  /* ---- Staff ------------------------------------------------------------- */
  'staff.created':    { action: 'create', entityType: 'staff', label: 'Staff member added',   severity: 'notice', retention: 'hr' },
  'staff.updated':    { action: 'update', entityType: 'staff', label: 'Staff member updated', severity: 'info',   retention: 'hr' },
  'staff.deleted':    { action: 'delete', entityType: 'staff', label: 'Staff member removed', severity: 'high',   retention: 'hr', requiresReason: true },

  /* ---- Fees -------------------------------------------------------------- */
  'fee.received':     { action: 'create', entityType: 'fee_receipts',   label: 'Fee received',        severity: 'notice', retention: 'operational' },
  'fee.cancelled':    { action: 'delete', entityType: 'fee_receipts',   label: 'Receipt cancelled',   severity: 'high',   retention: 'operational', requiresReason: true },
  'fee.config':       { action: 'update', entityType: 'fee_structures', label: 'Fee configuration changed', severity: 'notice', retention: 'operational' },
  'fee.concession':   { action: 'approve', entityType: 'fee_concessions', label: 'Concession granted', severity: 'high',  retention: 'operational', requiresReason: true },
  /**
   * Deciding a refund — the moment the school agrees money should leave.
   *
   * `requiresReason` is deliberately FALSE, unlike its neighbours. The reason
   * lives on `fee_refunds.reason`, which the database will not accept below ten
   * characters, and it is the requester's account of why the money is owed
   * back. What the approver adds is a note agreeing or refusing, and "Agreed."
   * is a complete one. Demanding ten more characters here would produce padding
   * in an audit trail rather than an explanation.
   */
  'fee.refunded':     { action: 'approve', entityType: 'fee_refunds', label: 'Refund decided', severity: 'high', retention: 'operational' },
  /**
   * Asking to write money off, and deciding it — two events, because they are
   * two acts by two people and an audit that recorded only the decision could
   * not show who proposed it.
   *
   * `requiresReason` is false on the request for the same reason it is false on
   * `fee.refunded`: the reason is on `fee_waivers.reason`, which the database
   * holds to ten characters, and asking for it twice produces padding. It is
   * TRUE on the decision, where the approver's own words are the only record of
   * why the school agreed to forgo the money.
   */
  'fee.waiver.requested': { action: 'create',  entityType: 'fee_waivers', label: 'Fee waiver requested', severity: 'notice', retention: 'operational' },
  'fee.waiver.decided':   { action: 'approve', entityType: 'fee_waivers', label: 'Fee waiver decided',   severity: 'high',   retention: 'operational', requiresReason: true },
  /**
   * Raising and withdrawing an adhoc charge (0271).
   *
   * `high` rather than `notice`, unlike the rest of fee configuration. Every
   * other event in this block records a change to a RULE — a price list, a
   * schedule, a concession policy. This one is a demand made on one named
   * family for a figure somebody chose, and it is the only line on a bill that
   * no price list explains. Who raised it, on whom, and for how much is the
   * question a fee dispute turns on.
   *
   * `requiresReason` is false on both for the reason `fee.refunded` gives: the
   * reason is on `fee_adhoc_charges.reason`, which the database will not accept
   * below three characters and which the form makes the point of the screen.
   * Asking for it twice produces padding, not an explanation.
   */
  /**
   * Asking for a receipt to be struck, and deciding it (0280).
   *
   * Two events beside `fee.cancelled`, not instead of it. `fee.cancelled` is
   * the moment the money stops counting, and it still fires — on the direct
   * strike, and again when an approval strikes the receipt — because that is
   * the line a reconciliation looks for. These two record the half of the story
   * a school that queues cancellations has and a school that does not: who
   * asked, and who agreed.
   *
   * `requiresReason` is false on both for `fee.refunded`'s reason. The request
   * carries its own reason, which the database holds to ten characters, and the
   * decision's note is required on a refusal by the schema and by the database.
   */
  'fee.cancel.requested': { action: 'create',  entityType: 'fee_receipts', label: 'Receipt cancellation requested', severity: 'notice', retention: 'operational' },
  'fee.cancel.decided':   { action: 'approve', entityType: 'fee_receipts', label: 'Receipt cancellation decided',   severity: 'high',   retention: 'operational' },
  /**
   * The student fee wallet (0281).
   *
   * Four events and not one, because the four are asked about separately. "Who
   * took money in" is a counter question; "who gave it back" is an approver's;
   * "who moved a balance by hand" is the one an auditor asks first, because it
   * is the only movement with no document behind it; and "who stopped a family
   * spending their own credit" is a complaint.
   *
   * `requiresReason` follows what the schema already demands, so the wrapper
   * and the form ask for the same thing: an adjustment and a closure carry a
   * compulsory sentence, and a deposit does not — "an advance" is the whole
   * answer most of the time, and a required box everybody fills with one word
   * has stopped meaning anything.
   *
   * The payout's reason lives on `fee_refunds.reason`, which the database will
   * not accept without ten characters — `fee.refunded` says the same about
   * itself for the same reason.
   */
  'fee.wallet.deposit':   { action: 'create', entityType: 'fee_receipts',        label: 'Held on account',      severity: 'notice', retention: 'operational' },
  'fee.wallet.payout':    { action: 'approve', entityType: 'fee_refunds',        label: 'Wallet paid back',     severity: 'high',   retention: 'operational' },
  'fee.wallet.adjusted':  { action: 'update', entityType: 'student_fee_wallets', label: 'Wallet adjusted',      severity: 'high',   retention: 'operational', requiresReason: true },
  'fee.wallet.closed':    { action: 'delete', entityType: 'student_fee_wallets', label: 'Wallet closed',        severity: 'high',   retention: 'operational', requiresReason: true },
  /**
   * Moving a balance between two children (0286).
   *
   * `high`, and with a compulsory reason, because it is the one movement that
   * takes money from one family and gives it to another — and unlike a refund
   * there is no voucher, no counterfoil and nothing the office can produce if
   * the first family asks where their advance went. This row is that record.
   */
  'fee.wallet.transfer':  { action: 'update', entityType: 'student_fee_wallets', label: 'Wallet moved',         severity: 'high',   retention: 'operational', requiresReason: true },
  'fee.adhoc.raised':     { action: 'create', entityType: 'fee_adhoc_charges', label: 'Adhoc charge raised',    severity: 'high', retention: 'operational' },
  'fee.adhoc.withdrawn':  { action: 'delete', entityType: 'fee_adhoc_charges', label: 'Adhoc charge withdrawn', severity: 'high', retention: 'operational' },

  /* ---- Attendance -------------------------------------------------------- */
  'attendance.saved':    { action: 'update', entityType: 'attendance', label: 'Attendance marked',  severity: 'info',   retention: 'operational' },
  'attendance.amended':  { action: 'update', entityType: 'attendance', label: 'Attendance amended', severity: 'notice', retention: 'operational', requiresReason: true },

  /* ---- Identity and access (the ones that matter most) ------------------- */
  'role.created':        { action: 'create', entityType: 'roles', label: 'Role created',   severity: 'high',     retention: 'permission' },
  'role.updated':        { action: 'update', entityType: 'roles', label: 'Role updated',   severity: 'high',     retention: 'permission' },
  'role.deleted':        { action: 'delete', entityType: 'roles', label: 'Role deleted',   severity: 'critical', retention: 'permission', requiresReason: true },
  'permission.granted':  { action: 'update', entityType: 'role_permissions', label: 'Permission granted', severity: 'high', retention: 'permission', requiresReason: true },
  'permission.revoked':  { action: 'update', entityType: 'role_permissions', label: 'Permission revoked', severity: 'high', retention: 'permission', requiresReason: true },
  'user.invited':        { action: 'create', entityType: 'profiles', label: 'User invited',   severity: 'notice',   retention: 'permission' },
  'user.role_changed':   { action: 'update', entityType: 'profiles', label: 'Role assigned',  severity: 'high',     retention: 'permission', requiresReason: true },
  'user.deactivated':    { action: 'update', entityType: 'profiles', label: 'User deactivated', severity: 'high',   retention: 'permission', requiresReason: true },
  'user.reactivated':    { action: 'restore', entityType: 'profiles', label: 'User reactivated', severity: 'high',  retention: 'permission' },

  /* ---- Library (M-library) --------------------------------------------- */
  'library.book.created':      { action: 'create', entityType: 'library_books',   label: 'Book catalogued',    severity: 'info',   retention: 'operational' },
  'library.book.updated':      { action: 'update', entityType: 'library_books',   label: 'Book updated',       severity: 'info',   retention: 'operational' },
  'library.book.archived':     { action: 'delete', entityType: 'library_books',   label: 'Book archived',      severity: 'notice', retention: 'operational' },
  'library.member.status':     { action: 'update', entityType: 'library_members', label: 'Member status changed', severity: 'notice', retention: 'operational', requiresReason: true },
  'library.fine.waiver.decided': { action: 'approve', entityType: 'library_fine_waivers', label: 'Library fine waiver decided', severity: 'high', retention: 'operational', requiresReason: true },
  'library.copy.lost':         { action: 'update', entityType: 'library_book_copies', label: 'Copy reported lost',    severity: 'high',   retention: 'operational' },
  'library.copy.damaged':      { action: 'update', entityType: 'library_book_copies', label: 'Copy reported damaged', severity: 'notice', retention: 'operational' },
  'library.copy.resolved':     { action: 'update', entityType: 'library_book_copies', label: 'Lost/damaged copy resolved', severity: 'notice', retention: 'operational' },
  'library.copy.transferred':  { action: 'update', entityType: 'library_book_copies', label: 'Copies transferred', severity: 'info', retention: 'operational' },
  'library.stock.verification.decided': { action: 'approve', entityType: 'library_stock_verification_sessions', label: 'Stock verification decided', severity: 'high', retention: 'operational' },
  'library.purchase.request.decided':   { action: 'approve', entityType: 'library_purchase_requests', label: 'Purchase request decided', severity: 'notice', retention: 'operational' },

  /* ---- Configuration ----------------------------------------------------- */
  'settings.updated':    { action: 'update', entityType: 'school_settings',     label: 'Settings changed',     severity: 'notice',   retention: 'operational' },
  'integration.updated': { action: 'update', entityType: 'school_integrations', label: 'Integration changed',  severity: 'critical', retention: 'security', requiresReason: true },
  'academic.updated':    { action: 'update', entityType: 'academic_sessions',   label: 'Academic setup changed', severity: 'notice', retention: 'operational' },
  'school.updated':      { action: 'update', entityType: 'schools',             label: 'School profile changed', severity: 'notice', retention: 'operational' },
} as const satisfies Record<string, AuditEventDef>;

export type AuditEventKey = keyof typeof AUDIT_EVENTS;

export const AUDIT_EVENT_KEYS = Object.keys(AUDIT_EVENTS) as AuditEventKey[];

/**
 * Widen one entry to the interface.
 *
 * The catalogue is `as const` so the keys stay literal, which means each value's
 * type lists only the properties that entry actually has — reading
 * `.requiresReason` off the union fails for the entries that omit it. Going
 * through the declared interface restores the optional property without losing
 * key inference.
 */
export function auditEvent(key: AuditEventKey): AuditEventDef {
  return AUDIT_EVENTS[key];
}

/** Events that block until a reason is given. Used by the UI to show the field. */
export function requiresReason(key: AuditEventKey): boolean {
  return auditEvent(key).requiresReason === true;
}
