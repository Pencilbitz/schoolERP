import {
  Banknote,
  BookMarked,
  Bus,
  CalendarClock,
  ClipboardList,
  GraduationCap,
  Headset,
  HeartPulse,
  KeyRound,
  Package,
  ShieldAlert,
  UserCheck,
  Users,
  Wallet,
  type LucideIcon,
} from '@/components/icons';

import { COMMUNICATION_CHANNELS } from '@/features/communication/schema';
import type { CommunicationAudience } from '@/types/database';

/**
 * Every message this product can send without a person pressing send.
 *
 * ── Why a catalogue in code, and not rows in a table ──────────────────────
 * Same decision as `features/fees/sms-template.ts`, and for the same two
 * reasons. First, the settings screens have to PRINT these sentences: a school
 * registers the exact text with its operator, and a screen that retypes what
 * the sender says is how the published text and the sent text drift apart. A
 * `server-only` module cannot be read by a client screen, and a database table
 * cannot be read by one either without a round trip that will one day be
 * skipped. Second, an event this build has never heard of must not delete a
 * school's saved text on upgrade — so the school's rows key on a string, and
 * this file is the dictionary that string is looked up in.
 *
 * ── What `status` means, and why it is not decoration ─────────────────────
 * `live` means this build genuinely fires it today, and `firesFrom` names the
 * module that does. `planned` means the event is catalogued, its default text
 * is written and a school may register it with its operator — which takes
 * weeks, so having the text early is worth something — but nothing in this
 * build sends it yet.
 *
 * Every screen that shows these MUST show that difference. The settings hub
 * next door greys its unbuilt tiles rather than hiding them for exactly this
 * reason: "we have not built this" and "you cannot find it" are different
 * sentences, and only the second one becomes a support call. An alerts screen
 * that listed seventy events as though all seventy fired would be the worst
 * version of that mistake — a school would switch on the absence alert, tell
 * four hundred parents to expect it, and hear nothing.
 *
 * ── Why one body serves email, WhatsApp, push and the notice board ────────
 * Because they are the same message. What separates SMS is not tone, it is a
 * hard 160-character meter and a registration that must match word for word;
 * that is a different sentence and gets its own field. Splitting the other four
 * would produce four copies of one paragraph that drift the first time somebody
 * corrects a date in one of them.
 */

/* -------------------------------------------------------------------------- */
/* Vocabulary                                                                 */
/* -------------------------------------------------------------------------- */

export const ALERT_MODULES = [
  'fees',
  'students',
  'attendance',
  'staff',
  'front_office',
  'admission',
  'exams',
  'transport',
  'library',
  'health',
  'discipline',
  'academics',
  'portal',
  'inventory',
  'payroll',
  'helpdesk',
] as const;

export type AlertModule = (typeof ALERT_MODULES)[number];

export const ALERT_MODULE_LABELS: Record<
  AlertModule,
  { label: string; hint: string; icon: LucideIcon }
> = {
  fees: { label: 'Fees', hint: 'Dues, receipts, refunds and the money that bounced', icon: Banknote },
  students: { label: 'Students', hint: 'The child\'s own record, covering joining, leaving and birthdays', icon: GraduationCap },
  attendance: { label: 'Attendance', hint: 'Who was not there, and who is repeatedly not there', icon: CalendarClock },
  staff: { label: 'Staff', hint: 'Leave, documents and the first day', icon: Users },
  front_office: { label: 'Front office & visitors', hint: 'The gate, the phone and the counter', icon: UserCheck },
  admission: { label: 'Admissions', hint: 'From the first enquiry to the seat being taken', icon: ClipboardList },
  exams: { label: 'Exams', hint: 'Timetables, hall tickets and results', icon: GraduationCap },
  transport: { label: 'Transport', hint: 'The bus, the stop and the paperwork behind both', icon: Bus },
  library: { label: 'Library', hint: 'Issued, due, overdue and back on the shelf', icon: BookMarked },
  health: { label: 'Health', hint: 'The messages a parent must not receive late', icon: HeartPulse },
  discipline: { label: 'Discipline', hint: 'What happened, and what the school did about it', icon: ShieldAlert },
  academics: { label: 'Academics', hint: 'Homework, timetable changes and the school calendar', icon: CalendarClock },
  portal: { label: 'Portal & logins', hint: 'How a family gets in, and back in', icon: KeyRound },
  inventory: { label: 'Stores & purchases', hint: 'Stock running out, and orders going through', icon: Package },
  payroll: { label: 'Payroll', hint: 'Payslips and the day the money lands', icon: Wallet },
  helpdesk: {
    label: 'Help desk',
    hint: 'Requests and complaints, and what the school did about each one',
    icon: Headset,
  },
};

export type AlertChannel = (typeof COMMUNICATION_CHANNELS)[number];

export interface AlertEvent {
  /** Stored on the school's rows. Never renamed — it is the join. */
  key: string;
  module: AlertModule;
  title: string;
  /** The thing that happens. Written as the event, not as the message. */
  trigger: string;
  /** Who hears about it by default. A school may change it per rule. */
  audience: CommunicationAudience;
  /** The channels this event is worth sending on. The default ticks. */
  channels: AlertChannel[];
  /** Whether this build actually fires it. See the note at the top. */
  status: 'live' | 'planned';
  /** For a live event, the module that sends it — so support has an answer. */
  firesFrom?: string;
  /** The placeholders the text below uses. */
  variables: string[];
  /** The subject line, and the notice-board heading. */
  subject: string;
  /** Under 160 characters, because that is one SMS and two cost twice. */
  sms: string;
  /** Email, WhatsApp, push and the notice board. */
  body: string;
}

/* -------------------------------------------------------------------------- */
/* The catalogue                                                              */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* The keys, as a type                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Every event key in this build, spelled once.
 *
 * ── Why this exists ───────────────────────────────────────────────────────
 * `fireAlert` took a `string`, and a string that does not name an event is not
 * a compile error — it is a runtime one, reported as "No alert in this build is
 * called …" into `communication_alert_log` and nowhere a person looks. So a
 * mistyped key in a module that fires one alert a term is a notification that
 * silently never sends, discovered by a parent not receiving it.
 *
 * Fifteen distinct keys are fired across this codebase today, every one of them
 * an untyped literal. Naming them as a union makes `tsc` the thing that catches
 * the typo, at the call site, before it ships.
 *
 * ── Why a separate list and not `as const` on the catalogue ────────────────
 * `ALERT_EVENTS` is fifteen hundred lines of objects that several modules read
 * and one of them sorts. `as const` would make all of it deeply readonly and
 * push that change through every consumer for a benefit this list gives on its
 * own. The two are held in step by `scripts/test/unit/alert-keys.test.ts`,
 * which fails if either gains an entry the other lacks — in both directions,
 * because a key removed from the catalogue and left here is the same bug
 * wearing the other hat.
 */
export const ALERT_EVENT_KEYS = [
  'helpdesk.ticket_raised',
  'helpdesk.ticket_replied',
  'helpdesk.ticket_resolved',
  'helpdesk.ticket_assigned',
  'helpdesk.ticket_reopened',
  'helpdesk.ticket_overdue',
  'fee.due_reminder',
  'fee.overdue_notice',
  'fee.payment_received',
  'fee.payment_failed',
  'fee.cheque_bounced',
  'fee.instalment_due',
  'fee.fine_applied',
  'fee.concession_approved',
  'fee.refund_processed',
  'fee.wallet_deposit',
  'fee.wallet_low',
  'fee.challan_ready',
  'student.enrolled',
  'student.birthday',
  'student.leave_approved',
  'student.leave_rejected',
  'student.leave_cancelled',
  'student.promoted',
  'student.tc_issued',
  'student.document_missing',
  'student.id_card_ready',
  'attendance.student_absent',
  'attendance.continuous_absence',
  'attendance.late_arrival',
  'attendance.monthly_summary',
  'staff.leave_applied',
  'staff.leave_approved',
  'staff.leave_rejected',
  'staff.leave_cancelled',
  'staff.missing_punch',
  'staff.birthday',
  'staff.document_expiry',
  'staff.joining_welcome',
  'visitor.checked_in',
  'visitor.checked_out',
  'visitor.student_pickup',
  'visitor.appointment_reminder',
  'visitor.gate_pass',
  'frontoffice.enquiry_logged',
  'frontoffice.callback_due',
  'frontoffice.complaint_logged',
  'frontoffice.complaint_resolved',
  'frontoffice.postal_received',
  'admission.application_received',
  'admission.documents_pending',
  'admission.interview_scheduled',
  'admission.offer_made',
  'admission.declined',
  'admission.fee_payment_link',
  'exam.timetable_published',
  'exam.hall_ticket_ready',
  'exam.result_published',
  'exam.marks_entry_due',
  'transport.route_assigned',
  'transport.stop_changed',
  'transport.vehicle_delayed',
  'transport.student_boarded',
  'transport.document_expiry',
  'library.book_issued',
  'library.due_reminder',
  'library.overdue_fine',
  'library.book_returned',
  'library.reservation_ready',
  'health.incident_alert',
  'health.immunization_due',
  'health.checkup_scheduled',
  'health.medication_given',
  'discipline.incident_logged',
  'discipline.action_recorded',
  'discipline.counselling_scheduled',
  'academics.homework_posted',
  'academics.timetable_changed',
  'academics.holiday_announced',
  'academics.ptm_scheduled',
  'academics.syllabus_published',
  'portal.parent_login',
  'portal.student_login',
  'portal.password_reset',
  'portal.login_otp',
  'inventory.low_stock',
  'inventory.item_issued',
  'purchase.order_approved',
  'payroll.payslip_ready',
  'payroll.salary_credited',
] as const;

export type AlertEventKey = (typeof ALERT_EVENT_KEYS)[number];

export const ALERT_EVENTS: AlertEvent[] = [
  /* ── Fees ──────────────────────────────────────────────────────────────── */
  {
    key: 'fee.due_reminder',
    module: 'fees',
    title: 'Fee due reminder',
    trigger: 'A family has an unpaid instalment and its due date is approaching.',
    audience: 'parents',
    channels: ['sms', 'email', 'push', 'whatsapp'],
    status: 'live',
    firesFrom: 'Fees → Reminders',
    variables: ['student_name', 'amount', 'due_date'],
    subject: 'Fee reminder for {{student_name}}',
    /**
     * "Ignore if already paid" is not padding, and must survive every edit. A
     * reminder is computed from what the office has recorded, and a family who
     * paid at the counter yesterday may not be recorded yet. Without that line
     * the school spends the morning on the phone; with it, nobody who has paid
     * is being accused of anything.
     */
    sms: 'Dear Parent, {{amount}} is due for {{student_name}} as on {{due_date}}. Please pay at the school office. Ignore if already paid.',
    body:
      'Dear Parent,\n\n' +
      '{{amount}} is outstanding for {{student_name}} as on {{due_date}}.\n\n' +
      'Please settle it at the school office or through the parent portal. ' +
      'If you have already paid, please ignore this message.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'fee.overdue_notice',
    module: 'fees',
    title: 'Fee overdue notice',
    trigger: 'An instalment’s due date has passed and it is still unpaid.',
    audience: 'parents',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'live',
    firesFrom:
      'The hourly alert sweep — /api/communication/alerts-dispatch finds the overdue families',
    variables: ['student_name', 'amount', 'due_date'],
    subject: 'Overdue fee for {{student_name}}',
    sms: 'Dear Parent, {{amount}} for {{student_name}} was due on {{due_date}} and is still pending. Please pay at the school office. Ignore if already paid.',
    body:
      'Dear Parent,\n\n' +
      '{{amount}} for {{student_name}} was due on {{due_date}} and has not yet reached us.\n\n' +
      'Please settle it at the earliest, or speak to the fee counter if you need time. ' +
      'If you have already paid, please ignore this message.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'fee.payment_received',
    module: 'fees',
    title: 'Payment received',
    trigger: 'A receipt is issued at the counter or a portal payment succeeds.',
    audience: 'parents',
    channels: ['sms', 'email', 'push', 'whatsapp'],
    status: 'live',
    firesFrom: 'Fees → Collect',
    variables: ['student_name', 'amount', 'receipt_no', 'payment_date'],
    subject: 'Receipt {{receipt_no}} for {{student_name}}',
    sms: 'Dear Parent, we have received {{amount}} for {{student_name}} on {{payment_date}}. Receipt {{receipt_no}}. Thank you.',
    body:
      'Dear Parent,\n\n' +
      'We have received {{amount}} towards the fees of {{student_name}} on {{payment_date}}.\n' +
      'Your receipt number is {{receipt_no}}, and a copy is available in the parent portal.\n\n' +
      'Thank you.\n\n— {{school_name}}',
  },
  {
    key: 'fee.payment_failed',
    module: 'fees',
    title: 'Online payment failed',
    trigger: 'A portal payment is refused or abandoned at the gateway.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'planned',
    variables: ['student_name', 'amount', 'payment_date'],
    subject: 'Your payment for {{student_name}} did not go through',
    /**
     * The last sentence is the one that matters. A failed gateway attempt very
     * often DOES leave the money debited for a day or two, and a parent who is
     * told to try again without being told that will pay twice.
     */
    sms: 'Dear Parent, the payment of {{amount}} for {{student_name}} on {{payment_date}} did not go through. If your account was debited it will be refunded automatically.',
    body:
      'Dear Parent,\n\n' +
      'The payment of {{amount}} for {{student_name}} attempted on {{payment_date}} was not completed.\n\n' +
      'Nothing has been recorded against the fees. If your account was debited, the amount is ' +
      'returned by the bank automatically, usually within five working days — please do not pay ' +
      'twice on account of this message.\n\n— {{school_name}}',
  },
  {
    key: 'fee.cheque_bounced',
    module: 'fees',
    title: 'Cheque returned',
    trigger: 'A cheque is marked bounced during bank reconciliation.',
    audience: 'parents',
    channels: ['sms', 'email'],
    status: 'live',
    firesFrom: 'Fees → Receipts',
    variables: ['student_name', 'amount', 'reference'],
    subject: 'Cheque returned for {{student_name}}',
    sms: 'Dear Parent, the cheque {{reference}} for {{amount}} towards {{student_name}} has been returned unpaid by the bank. Please contact the fee office.',
    body:
      'Dear Parent,\n\n' +
      'Cheque {{reference}} for {{amount}}, presented towards the fees of {{student_name}}, has been ' +
      'returned unpaid by the bank. The amount is once again shown as outstanding.\n\n' +
      'Please contact the fee office so we can settle it.\n\n— {{school_name}}',
  },
  {
    key: 'fee.instalment_due',
    module: 'fees',
    title: 'Next instalment opens',
    trigger: 'A term or instalment becomes payable on the fee schedule.',
    audience: 'parents',
    channels: ['sms', 'email', 'notice', 'whatsapp'],
    status: 'live',
    firesFrom:
      'The hourly alert sweep — /api/communication/alerts-dispatch finds the instalments coming due',
    variables: ['student_name', 'amount', 'due_date', 'fee_for'],
    subject: '{{fee_for}} fees are now due',
    sms: 'Dear Parent, {{fee_for}} fees of {{amount}} for {{student_name}} are payable by {{due_date}}. Please pay at the school office.',
    body:
      'Dear Parent,\n\n' +
      '{{fee_for}} fees for {{student_name}} come to {{amount}} and are payable by {{due_date}}.\n\n' +
      'You may pay at the school office or through the parent portal.\n\n— {{school_name}}',
  },
  {
    key: 'fee.fine_applied',
    module: 'fees',
    title: 'Late fee applied',
    trigger: 'A late-payment fine is added to a student’s account.',
    audience: 'parents',
    channels: ['sms', 'email'],
    status: 'planned',
    variables: ['student_name', 'amount', 'due_date'],
    subject: 'Late fee added for {{student_name}}',
    sms: 'Dear Parent, a late fee of {{amount}} has been added for {{student_name}} as the dues of {{due_date}} are still pending.',
    body:
      'Dear Parent,\n\n' +
      'A late fee of {{amount}} has been added to the account of {{student_name}}, as the amount ' +
      'due on {{due_date}} is still pending.\n\n' +
      'If this is an error, or if you have already paid, please speak to the fee office and we ' +
      'will correct it.\n\n— {{school_name}}',
  },
  {
    key: 'fee.concession_approved',
    module: 'fees',
    title: 'Concession approved',
    trigger: 'A waiver or concession is approved on a student’s account.',
    audience: 'parents',
    channels: ['sms', 'email'],
    status: 'live',
    firesFrom: 'Fees → Concessions',
    variables: ['student_name', 'amount', 'fee_for'],
    subject: 'Fee concession approved for {{student_name}}',
    sms: 'Dear Parent, a concession of {{amount}} has been approved on the {{fee_for}} fees of {{student_name}}. The revised amount is shown in the portal.',
    body:
      'Dear Parent,\n\n' +
      'A concession of {{amount}} has been approved on the {{fee_for}} fees of {{student_name}}.\n\n' +
      'The revised balance is shown in the parent portal and on your next receipt.\n\n— {{school_name}}',
  },
  {
    key: 'fee.refund_processed',
    module: 'fees',
    title: 'Refund processed',
    trigger: 'A refund or cancellation is approved and paid out.',
    audience: 'parents',
    channels: ['sms', 'email'],
    status: 'live',
    firesFrom:
      'The refund desk — features/fees/actions.ts, on the FINAL approval only, never on a partial signature',
    variables: ['student_name', 'amount', 'reference'],
    subject: 'Refund processed for {{student_name}}',
    sms: 'Dear Parent, a refund of {{amount}} for {{student_name}} has been processed. Reference {{reference}}.',
    body:
      'Dear Parent,\n\n' +
      'A refund of {{amount}} against the account of {{student_name}} has been processed under ' +
      'reference {{reference}}.\n\n' +
      'Bank credits usually appear within five working days.\n\n— {{school_name}}',
  },
  {
    key: 'fee.wallet_deposit',
    module: 'fees',
    title: 'Deposit added to wallet',
    trigger: 'Money is deposited into a student’s fee wallet.',
    audience: 'parents',
    channels: ['sms', 'push', 'email'],
    status: 'planned',
    variables: ['student_name', 'amount', 'balance'],
    subject: 'Wallet deposit for {{student_name}}',
    sms: 'Dear Parent, {{amount}} has been added to the wallet of {{student_name}}. Balance {{balance}}.',
    body:
      'Dear Parent,\n\n' +
      '{{amount}} has been credited to the fee wallet of {{student_name}}. The balance held is now ' +
      '{{balance}}, and it will be set against fees as they fall due.\n\n— {{school_name}}',
  },
  {
    key: 'fee.wallet_low',
    module: 'fees',
    title: 'Wallet balance low',
    trigger: 'A wallet balance falls below the school’s threshold.',
    audience: 'parents',
    channels: ['sms', 'push'],
    status: 'planned',
    variables: ['student_name', 'balance'],
    subject: 'Wallet balance low for {{student_name}}',
    sms: 'Dear Parent, the wallet balance for {{student_name}} is down to {{balance}}. Please top it up at the school office.',
    body:
      'Dear Parent,\n\n' +
      'The fee wallet of {{student_name}} is down to {{balance}}. Please top it up at the school ' +
      'office or through the portal so that upcoming charges are covered.\n\n— {{school_name}}',
  },
  {
    key: 'fee.challan_ready',
    module: 'fees',
    title: 'Fee challan ready',
    trigger: 'A bank challan is generated for a student.',
    audience: 'parents',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'live',
    firesFrom:
      'The challan desk — features/fees/challan-print.ts, on commit only, never on a reprint',
    variables: ['student_name', 'amount', 'challan_no', 'due_date'],
    subject: 'Fee challan {{challan_no}} for {{student_name}}',
    sms: 'Dear Parent, challan {{challan_no}} for {{amount}} towards {{student_name}} is ready. Pay at the bank before {{due_date}}.',
    body:
      'Dear Parent,\n\n' +
      'Challan {{challan_no}} for {{amount}} towards the fees of {{student_name}} is ready and may ' +
      'be downloaded from the parent portal.\n\n' +
      'Please pay it at the bank on or before {{due_date}} and keep the school copy.\n\n— {{school_name}}',
  },

  /* ── Students ──────────────────────────────────────────────────────────── */
  {
    key: 'student.enrolled',
    module: 'students',
    title: 'Admission confirmed — welcome',
    trigger: 'An applicant becomes a student on the roll.',
    audience: 'parents',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'live',
    firesFrom: 'Students → New student',
    variables: ['student_name', 'admission_no', 'class', 'school_name'],
    subject: 'Welcome to {{school_name}}',
    sms: 'Dear Parent, {{student_name}} is now enrolled in {{class}} at {{school_name}}. Admission number {{admission_no}}.',
    body:
      'Dear Parent,\n\n' +
      'We are glad to confirm that {{student_name}} has been enrolled in {{class}}.\n' +
      'The admission number is {{admission_no}} — please quote it in any correspondence with the ' +
      'office.\n\n' +
      'Your parent portal login will follow separately.\n\n— {{school_name}}',
  },
  {
    key: 'student.birthday',
    module: 'students',
    title: 'Student birthday',
    trigger: 'A student’s date of birth matches today.',
    audience: 'parents',
    /*
      `email` was missing here while `subject` and `body` below were both
      written for it — so a school could tick Email on this alert, save it, see
      it listed, and have the channel silently intersected away at send time.
      The content was always email-shaped; only the permission was absent.
    */
    channels: ['sms', 'email', 'push', 'whatsapp'],
    status: 'live',
    firesFrom: 'The nightly sweep',
    variables: ['student_name', 'school_name'],
    subject: 'Happy birthday, {{student_name}}',
    sms: 'Wishing {{student_name}} a very happy birthday. — {{school_name}}',
    body:
      'Dear Parent,\n\n' +
      'Everyone at {{school_name}} wishes {{student_name}} a very happy birthday and a wonderful ' +
      'year ahead.\n\n— {{school_name}}',
  },
  {
    key: 'student.leave_approved',
    module: 'students',
    title: 'Student leave approved',
    trigger: 'A leave request for a student is approved.',
    audience: 'parents',
    channels: ['sms', 'push', 'email'],
    status: 'live',
    firesFrom: 'Students → Leave',
    variables: ['student_name', 'from_date', 'to_date'],
    subject: 'Leave approved for {{student_name}}',
    sms: 'Dear Parent, leave for {{student_name}} from {{from_date}} to {{to_date}} has been approved.',
    body:
      'Dear Parent,\n\n' +
      'The leave requested for {{student_name}} from {{from_date}} to {{to_date}} has been ' +
      'approved. These days will be marked as approved leave rather than as absence.\n\n— {{school_name}}',
  },
  {
    key: 'student.leave_rejected',
    module: 'students',
    title: 'Student leave declined',
    trigger: 'A leave request for a student is declined.',
    audience: 'parents',
    channels: ['sms', 'push', 'email'],
    status: 'live',
    firesFrom: 'Students → Leave',
    variables: ['student_name', 'from_date', 'to_date'],
    subject: 'Leave request for {{student_name}}',
    sms: 'Dear Parent, the leave requested for {{student_name}} from {{from_date}} to {{to_date}} could not be approved. Please contact the class teacher.',
    body:
      'Dear Parent,\n\n' +
      'The leave requested for {{student_name}} from {{from_date}} to {{to_date}} could not be ' +
      'approved.\n\n' +
      'Please speak to the class teacher, who can explain and, where possible, suggest an ' +
      'alternative.\n\n— {{school_name}}',
  },
  {
    key: 'student.leave_cancelled',
    module: 'students',
    title: 'Approved student leave cancelled',
    trigger: 'A family cancels leave that was already approved, on or before its first day.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'live',
    firesFrom: 'Parent portal → Leave',
    variables: ['student_name', 'from_date', 'to_date'],
    subject: 'Leave cancelled for {{student_name}}',
    sms: 'The approved leave for {{student_name}} from {{from_date}} to {{to_date}} has been cancelled by the family. Please mark attendance as usual.',
    body:
      'The approved leave for {{student_name}} from {{from_date}} to {{to_date}} has been ' +
      'cancelled by the family.\n\n' +
      'The leave marks on the days still ahead have been cleared, so please mark attendance ' +
      'as usual.\n\n— {{school_name}}',
  },
  {
    key: 'student.promoted',
    module: 'students',
    title: 'Promoted to the next class',
    trigger: 'A student is promoted during the year-end roll-over.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'live',
    firesFrom:
      'The promotion run — features/promotion/actions.ts, once per run rather than once per child',
    variables: ['student_name', 'class', 'academic_year'],
    subject: '{{student_name}} moves up to {{class}}',
    sms: 'Dear Parent, {{student_name}} has been promoted to {{class}} for {{academic_year}}. Congratulations.',
    body:
      'Dear Parent,\n\n' +
      '{{student_name}} has been promoted to {{class}} for the academic year {{academic_year}}.\n\n' +
      'Details of books, uniform and the reopening date will follow.\n\n— {{school_name}}',
  },
  {
    key: 'student.tc_issued',
    module: 'students',
    title: 'Transfer certificate issued',
    trigger: 'A leaving certificate is issued for a student.',
    audience: 'parents',
    channels: ['sms', 'email'],
    status: 'live',
    firesFrom: 'Students → Exits',
    variables: ['student_name', 'tc_no', 'date'],
    subject: 'Transfer certificate for {{student_name}}',
    sms: 'Dear Parent, the transfer certificate {{tc_no}} for {{student_name}} was issued on {{date}}. Please collect it from the office.',
    body:
      'Dear Parent,\n\n' +
      'The transfer certificate for {{student_name}}, numbered {{tc_no}}, was issued on {{date}} ' +
      'and may be collected from the school office.\n\n' +
      'We wish {{student_name}} every success.\n\n— {{school_name}}',
  },
  {
    key: 'student.document_missing',
    module: 'students',
    title: 'Document still outstanding',
    trigger: 'A required document is missing from a student’s file.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'live',
    firesFrom: 'Scheduled sweep → Communication → Alerts',
    variables: ['student_name', 'document_name'],
    subject: 'Document pending for {{student_name}}',
    sms: 'Dear Parent, the {{document_name}} for {{student_name}} is still awaited. Please submit it at the school office.',
    body:
      'Dear Parent,\n\n' +
      'Our records show that the {{document_name}} for {{student_name}} has not yet reached us.\n\n' +
      'Please submit a copy at the school office at your earliest convenience so that the file is ' +
      'complete.\n\n— {{school_name}}',
  },
  {
    key: 'student.id_card_ready',
    module: 'students',
    title: 'ID card ready',
    trigger: 'An identity card is printed for a student.',
    audience: 'parents',
    channels: ['sms', 'push'],
    status: 'planned',
    variables: ['student_name'],
    subject: 'ID card ready for {{student_name}}',
    sms: 'Dear Parent, the school ID card for {{student_name}} is ready and may be collected from the class teacher.',
    body:
      'Dear Parent,\n\n' +
      'The school identity card for {{student_name}} has been printed and may be collected from ' +
      'the class teacher.\n\n— {{school_name}}',
  },

  /* ── Attendance ────────────────────────────────────────────────────────── */
  {
    key: 'attendance.student_absent',
    module: 'attendance',
    title: 'Absent today',
    trigger: 'A student is marked absent in the day’s register.',
    audience: 'parents',
    channels: ['sms', 'push', 'whatsapp'],
    status: 'live',
    firesFrom: 'Attendance → Register',
    variables: ['student_name', 'date'],
    /**
     * "If this is unexpected" is the whole reason a school sends this at all.
     * The message is not a reprimand — it is the check that a child who left
     * home this morning actually arrived.
     */
    subject: '{{student_name}} was marked absent',
    sms: 'Dear Parent, {{student_name}} was marked absent on {{date}}. If this is unexpected, please contact the school office.',
    body:
      'Dear Parent,\n\n' +
      '{{student_name}} was marked absent on {{date}}.\n\n' +
      'If this is unexpected, please contact the school office straight away.\n\n— {{school_name}}',
  },
  {
    key: 'attendance.continuous_absence',
    module: 'attendance',
    title: 'Absent several days running',
    trigger: 'A student passes the school’s consecutive-absence threshold.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'live',
    firesFrom: 'The nightly sweep',
    variables: ['student_name', 'days', 'date'],
    subject: '{{student_name}} has been absent for {{days}} days',
    sms: 'Dear Parent, {{student_name}} has been absent for {{days}} days up to {{date}}. Please contact the class teacher.',
    body:
      'Dear Parent,\n\n' +
      '{{student_name}} has now been absent for {{days}} consecutive days, up to {{date}}.\n\n' +
      'Please contact the class teacher so we can record the reason and help {{student_name}} ' +
      'catch up on what has been missed.\n\n— {{school_name}}',
  },
  {
    key: 'attendance.late_arrival',
    module: 'attendance',
    title: 'Late arrival',
    trigger: 'A student is marked late at the gate or in the register.',
    audience: 'parents',
    channels: ['sms', 'push'],
    status: 'live',
    firesFrom: 'Attendance → Register',
    variables: ['student_name', 'date', 'time'],
    subject: '{{student_name}} arrived late',
    /*
      "Marked late at", not "reached school at": `time` is the gate punch when
      there is one, and otherwise the moment the register was saved, which is
      when the school marked it and not necessarily when the child walked in.
    */
    sms: 'Dear Parent, {{student_name}} was marked late at {{time}} on {{date}}. If this is unexpected, please contact the school office.',
    body:
      'Dear Parent,\n\n' +
      '{{student_name}} was marked late at {{time}} on {{date}}.\n\n' +
      'We are letting you know so that it can be looked into if it was not expected.\n\n— {{school_name}}',
  },
  {
    key: 'attendance.monthly_summary',
    module: 'attendance',
    title: 'Monthly attendance summary',
    trigger: 'The month closes.',
    audience: 'parents',
    channels: ['email', 'push', 'whatsapp'],
    status: 'live',
    firesFrom: 'Scheduled sweep → Communication → Alerts',
    variables: ['student_name', 'month', 'present_days', 'total_days', 'percentage'],
    subject: 'Attendance for {{student_name}} — {{month}}',
    sms: 'Dear Parent, {{student_name}} attended {{present_days}} of {{total_days}} days in {{month}} ({{percentage}}).',
    body:
      'Dear Parent,\n\n' +
      'In {{month}}, {{student_name}} was present on {{present_days}} of {{total_days}} school ' +
      'days — {{percentage}}.\n\n' +
      'The day-by-day record is available in the parent portal.\n\n— {{school_name}}',
  },

  /* ── Staff ─────────────────────────────────────────────────────────────── */
  {
    key: 'staff.leave_applied',
    module: 'staff',
    title: 'Leave request awaiting approval',
    trigger: 'A staff member applies for leave.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'live',
    firesFrom: 'Staff → Leave',
    variables: ['staff_name', 'from_date', 'to_date', 'leave_type'],
    subject: 'Leave request from {{staff_name}}',
    sms: '{{staff_name}} has applied for {{leave_type}} from {{from_date}} to {{to_date}}. Please review it.',
    body:
      '{{staff_name}} has applied for {{leave_type}} from {{from_date}} to {{to_date}}.\n\n' +
      'It is waiting for your approval in Staff → Leave.',
  },
  {
    key: 'staff.leave_approved',
    module: 'staff',
    title: 'Leave approved',
    trigger: 'A staff leave request is approved.',
    audience: 'staff',
    channels: ['push', 'email', 'sms'],
    status: 'live',
    firesFrom: 'Staff → Leave',
    variables: ['staff_name', 'from_date', 'to_date', 'leave_type'],
    subject: 'Your leave has been approved',
    sms: 'Dear {{staff_name}}, your {{leave_type}} from {{from_date}} to {{to_date}} has been approved.',
    body:
      'Dear {{staff_name}},\n\n' +
      'Your {{leave_type}} from {{from_date}} to {{to_date}} has been approved.\n\n' +
      'Please arrange cover for your periods before you go.\n\n— {{school_name}}',
  },
  {
    key: 'staff.leave_rejected',
    module: 'staff',
    title: 'Leave declined',
    trigger: 'A staff leave request is declined.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'live',
    firesFrom: 'Staff → Leave',
    variables: ['staff_name', 'from_date', 'to_date', 'leave_type'],
    subject: 'Your leave request',
    sms: 'Dear {{staff_name}}, your {{leave_type}} from {{from_date}} to {{to_date}} could not be approved. Please speak to your head of department.',
    body:
      'Dear {{staff_name}},\n\n' +
      'Your {{leave_type}} from {{from_date}} to {{to_date}} could not be approved.\n\n' +
      'Please speak to your head of department, who can explain and look at alternatives.\n\n— {{school_name}}',
  },
  {
    key: 'staff.leave_cancelled',
    module: 'staff',
    title: 'Approved leave cancelled',
    trigger: 'A staff member, or HR, cancels leave that was already approved, on or before its first day.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'live',
    firesFrom: 'Staff → Leave',
    variables: ['staff_name', 'from_date', 'to_date', 'leave_type'],
    subject: 'Leave cancelled: {{staff_name}}',
    sms: '{{staff_name}} has cancelled the approved {{leave_type}} from {{from_date}} to {{to_date}} and will be at work.',
    body:
      '{{staff_name}} has cancelled the approved {{leave_type}} from {{from_date}} to {{to_date}}.\n\n' +
      'They will be at work on those days, so any cover arranged for them can be released. ' +
      'The days are back in their balance.\n\n— {{school_name}}',
  },
  {
    key: 'staff.missing_punch',
    module: 'staff',
    title: 'Missing attendance punch',
    trigger: 'A staff member has an in-punch with no out-punch for the day.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'planned',
    variables: ['staff_name', 'date'],
    subject: 'Attendance incomplete for {{date}}',
    sms: 'Dear {{staff_name}}, your attendance for {{date}} has no closing punch. Please regularise it.',
    body:
      'Dear {{staff_name}},\n\n' +
      'Your attendance record for {{date}} has an arrival but no departure.\n\n' +
      'Please regularise it in Staff → Attendance before the month is closed, or the day will be ' +
      'counted as incomplete.\n\n— {{school_name}}',
  },
  {
    key: 'staff.birthday',
    module: 'staff',
    title: 'Staff birthday',
    trigger: 'A staff member’s date of birth matches today.',
    audience: 'staff',
    channels: ['push', 'sms'],
    status: 'live',
    firesFrom: 'The nightly sweep',
    variables: ['staff_name', 'school_name'],
    subject: 'Happy birthday, {{staff_name}}',
    sms: 'Wishing {{staff_name}} a very happy birthday. — {{school_name}}',
    body: 'Everyone at {{school_name}} wishes {{staff_name}} a very happy birthday.',
  },
  {
    key: 'staff.document_expiry',
    module: 'staff',
    title: 'Staff document expiring',
    trigger: 'A qualification, licence or contract is close to its expiry date.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'planned',
    variables: ['staff_name', 'document_name', 'expiry_date'],
    subject: '{{document_name}} expires on {{expiry_date}}',
    sms: 'Dear {{staff_name}}, your {{document_name}} expires on {{expiry_date}}. Please submit a renewal to the office.',
    body:
      'Dear {{staff_name}},\n\n' +
      'Your {{document_name}} on file expires on {{expiry_date}}.\n\n' +
      'Please give the office a renewed copy before then so that your record stays complete.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'staff.joining_welcome',
    module: 'staff',
    title: 'New joiner welcome',
    trigger: 'A staff record is created with a joining date.',
    audience: 'staff',
    channels: ['email', 'sms'],
    status: 'planned',
    variables: ['staff_name', 'employee_no', 'school_name', 'date'],
    subject: 'Welcome to {{school_name}}',
    sms: 'Dear {{staff_name}}, welcome to {{school_name}}. Your employee number is {{employee_no}}. Please report to the office on {{date}}.',
    body:
      'Dear {{staff_name}},\n\n' +
      'Welcome to {{school_name}}. Your employee number is {{employee_no}}.\n\n' +
      'Please report to the school office on {{date}} with your original documents. Your system ' +
      'login will be handed over on the day.\n\n— {{school_name}}',
  },

  /* ── Front office & visitors ───────────────────────────────────────────── */
  {
    key: 'visitor.checked_in',
    module: 'front_office',
    title: 'Visitor checked in',
    trigger: 'A visitor is registered at the gate.',
    audience: 'staff',
    channels: ['push', 'sms'],
    status: 'live',
    firesFrom: 'Front office → Visitors',
    variables: ['visitor_name', 'host_name', 'purpose', 'time'],
    subject: '{{visitor_name}} is at reception',
    sms: '{{visitor_name}} has arrived at reception at {{time}} to see {{host_name}} regarding {{purpose}}.',
    body:
      '{{visitor_name}} checked in at reception at {{time}}.\n\n' +
      'To see: {{host_name}}\nPurpose: {{purpose}}\n\n' +
      'Please come down or ask the front desk to send them up.',
  },
  {
    key: 'visitor.checked_out',
    module: 'front_office',
    title: 'Visitor checked out',
    trigger: 'A visitor’s pass is closed at the gate.',
    audience: 'staff',
    channels: ['push'],
    status: 'live',
    firesFrom: 'Front office → Visitors',
    variables: ['visitor_name', 'time'],
    subject: '{{visitor_name}} has left',
    sms: '{{visitor_name}} checked out at {{time}}.',
    body: '{{visitor_name}} checked out of the premises at {{time}} and the pass has been closed.',
  },
  {
    key: 'visitor.student_pickup',
    module: 'front_office',
    title: 'Student collected during school hours',
    trigger: 'A student is signed out at the gate before the end of the day.',
    audience: 'parents',
    channels: ['sms', 'push', 'whatsapp'],
    status: 'planned',
    variables: ['student_name', 'visitor_name', 'time', 'date'],
    /**
     * The one alert on this list a school cannot afford to send late. It is
     * addressed to the PARENT, not to the person collecting: its whole purpose
     * is that the family finds out a child left the premises with somebody,
     * while there is still time to say "that was not arranged".
     */
    subject: '{{student_name}} was collected from school',
    sms: 'Dear Parent, {{student_name}} was collected from school by {{visitor_name}} at {{time}} on {{date}}. Contact the office at once if this was not arranged.',
    body:
      'Dear Parent,\n\n' +
      '{{student_name}} was signed out of school by {{visitor_name}} at {{time}} on {{date}}.\n\n' +
      'If this was not arranged by you, please telephone the school office immediately.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'visitor.appointment_reminder',
    module: 'front_office',
    title: 'Appointment reminder',
    trigger: 'A booked appointment is approaching.',
    audience: 'all',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'planned',
    variables: ['visitor_name', 'host_name', 'date', 'time'],
    subject: 'Your appointment at {{school_name}}',
    sms: 'Dear {{visitor_name}}, your appointment with {{host_name}} is on {{date}} at {{time}}. Please report to reception.',
    body:
      'Dear {{visitor_name}},\n\n' +
      'This is a reminder of your appointment with {{host_name}} on {{date}} at {{time}}.\n\n' +
      'Please report to reception a few minutes early and carry a photo ID.\n\n— {{school_name}}',
  },
  {
    key: 'visitor.gate_pass',
    module: 'front_office',
    title: 'Gate pass issued',
    trigger: 'A gate pass is issued for a visitor or a vehicle.',
    audience: 'all',
    channels: ['sms', 'whatsapp'],
    status: 'planned',
    variables: ['visitor_name', 'reference', 'date'],
    subject: 'Gate pass {{reference}}',
    sms: 'Dear {{visitor_name}}, your gate pass {{reference}} for {{date}} is ready. Please show this message at the gate.',
    body:
      'Dear {{visitor_name}},\n\n' +
      'Gate pass {{reference}} has been issued for {{date}}. Please show this message and a photo ' +
      'ID at the gate.\n\n— {{school_name}}',
  },
  {
    key: 'frontoffice.enquiry_logged',
    module: 'front_office',
    title: 'Enquiry acknowledged',
    trigger: 'A walk-in or telephone enquiry is recorded.',
    audience: 'all',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'live',
    firesFrom: 'Front office → Enquiries',
    variables: ['contact_name', 'reference', 'school_name'],
    subject: 'We have your enquiry',
    sms: 'Dear {{contact_name}}, thank you for your enquiry. Reference {{reference}}. We will call you back shortly. — {{school_name}}',
    body:
      'Dear {{contact_name}},\n\n' +
      'Thank you for your enquiry, which we have recorded under reference {{reference}}.\n\n' +
      'A member of our team will contact you shortly. If it is urgent, please call the school ' +
      'office.\n\n— {{school_name}}',
  },
  {
    key: 'frontoffice.callback_due',
    module: 'front_office',
    title: 'Follow-up call due',
    trigger: 'A promised call-back date arrives.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'live',
    firesFrom: 'Scheduled sweep → Communication → Alerts',
    variables: ['contact_name', 'reference', 'date'],
    subject: 'Call {{contact_name}} back today',
    sms: 'Follow-up call due today for {{contact_name}}, reference {{reference}}.',
    body:
      'A follow-up call is due today for {{contact_name}} (reference {{reference}}), promised on ' +
      '{{date}}.\n\nOpen Front Office → Calls to record the outcome.',
  },
  {
    key: 'frontoffice.complaint_logged',
    module: 'front_office',
    title: 'Complaint registered',
    trigger: 'A complaint is recorded at the front desk.',
    audience: 'all',
    channels: ['sms', 'email'],
    status: 'live',
    firesFrom: 'Front office → Enquiries',
    variables: ['contact_name', 'reference'],
    subject: 'Your complaint has been registered',
    sms: 'Dear {{contact_name}}, your complaint has been registered under reference {{reference}}. We will revert after looking into it.',
    body:
      'Dear {{contact_name}},\n\n' +
      'Your complaint has been registered under reference {{reference}}.\n\n' +
      'It has been passed to the person responsible, and we will come back to you once it has ' +
      'been looked into.\n\n— {{school_name}}',
  },
  {
    key: 'frontoffice.complaint_resolved',
    module: 'front_office',
    title: 'Complaint closed',
    trigger: 'A complaint is marked resolved.',
    audience: 'all',
    channels: ['sms', 'email'],
    status: 'planned',
    variables: ['contact_name', 'reference'],
    subject: 'Your complaint {{reference}} has been closed',
    sms: 'Dear {{contact_name}}, your complaint {{reference}} has been resolved and closed. Please contact us if anything remains.',
    body:
      'Dear {{contact_name}},\n\n' +
      'Your complaint under reference {{reference}} has been looked into and closed.\n\n' +
      'If you feel anything remains unresolved, please reply to this message or call the school ' +
      'office.\n\n— {{school_name}}',
  },
  {
    key: 'frontoffice.postal_received',
    module: 'front_office',
    title: 'Post received for you',
    trigger: 'An inward letter or parcel is logged against a person.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'planned',
    variables: ['recipient_name', 'reference', 'date'],
    subject: 'Post waiting at reception',
    sms: 'Dear {{recipient_name}}, an item ({{reference}}) received on {{date}} is waiting for you at reception.',
    body:
      'Dear {{recipient_name}},\n\n' +
      'An item logged as {{reference}} was received on {{date}} and is waiting for you at ' +
      'reception.\n\n— {{school_name}}',
  },

  /* ── Admissions ────────────────────────────────────────────────────────── */
  {
    key: 'admission.application_received',
    module: 'admission',
    title: 'Application received',
    trigger: 'An admission application is submitted.',
    audience: 'all',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'live',
    firesFrom: 'Admissions → Enquiries',
    variables: ['contact_name', 'student_name', 'application_no'],
    subject: 'Application {{application_no}} received',
    sms: 'Dear {{contact_name}}, the application for {{student_name}} has been received. Number {{application_no}}. We will contact you shortly.',
    body:
      'Dear {{contact_name}},\n\n' +
      'We have received the admission application for {{student_name}}, numbered ' +
      '{{application_no}}.\n\n' +
      'Please quote this number in any correspondence. We will contact you about the next step.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'admission.documents_pending',
    module: 'admission',
    title: 'Documents still needed',
    trigger: 'A mandatory admission document has not been uploaded.',
    audience: 'all',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'live',
    firesFrom: 'Scheduled sweep → Communication → Alerts',
    variables: ['contact_name', 'student_name', 'document_name', 'application_no'],
    subject: 'Documents pending for {{application_no}}',
    sms: 'Dear {{contact_name}}, the {{document_name}} for {{student_name}} is still awaited against application {{application_no}}.',
    body:
      'Dear {{contact_name}},\n\n' +
      'The application {{application_no}} for {{student_name}} cannot move forward until we have ' +
      'the {{document_name}}.\n\n' +
      'Please upload it in the application portal or bring a copy to the school office.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'admission.interview_scheduled',
    module: 'admission',
    title: 'Interview scheduled',
    trigger: 'An interview or interaction slot is booked.',
    audience: 'all',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'planned',
    variables: ['contact_name', 'student_name', 'date', 'time'],
    subject: 'Interaction scheduled for {{student_name}}',
    sms: 'Dear {{contact_name}}, the interaction for {{student_name}} is on {{date}} at {{time}}. Please reach the school 15 minutes early.',
    body:
      'Dear {{contact_name}},\n\n' +
      'The admission interaction for {{student_name}} has been scheduled on {{date}} at ' +
      '{{time}}.\n\n' +
      'Please reach the school fifteen minutes early and bring the original documents.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'admission.offer_made',
    module: 'admission',
    title: 'Seat offered',
    trigger: 'An application is approved and a seat is offered.',
    audience: 'all',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'planned',
    variables: ['contact_name', 'student_name', 'class', 'due_date'],
    sms: 'Dear {{contact_name}}, we are pleased to offer {{student_name}} a seat in {{class}}. Please confirm by {{due_date}}.',
    subject: 'A seat for {{student_name}} in {{class}}',
    body:
      'Dear {{contact_name}},\n\n' +
      'We are pleased to offer {{student_name}} a seat in {{class}}.\n\n' +
      'To confirm it, please complete the admission formalities and pay the admission fee on or ' +
      'before {{due_date}}. The seat is held until then.\n\n— {{school_name}}',
  },
  {
    key: 'admission.declined',
    module: 'admission',
    title: 'Application not successful',
    trigger: 'An application is rejected or the waiting list closes.',
    audience: 'all',
    channels: ['sms', 'email'],
    status: 'live',
    firesFrom: 'Admissions → Outcome',
    variables: ['contact_name', 'student_name', 'academic_year'],
    subject: 'About the application for {{student_name}}',
    sms: 'Dear {{contact_name}}, we are unable to offer {{student_name}} a seat for {{academic_year}}. Thank you for your interest.',
    body:
      'Dear {{contact_name}},\n\n' +
      'Thank you for considering us for {{student_name}}. We are sorry to say that we are not ' +
      'able to offer a seat for {{academic_year}}.\n\n' +
      'We wish {{student_name}} every success, and you are welcome to apply again next year.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'admission.fee_payment_link',
    module: 'admission',
    title: 'Admission fee payable',
    trigger: 'An admission fee becomes payable on an offered seat.',
    audience: 'all',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'planned',
    variables: ['contact_name', 'student_name', 'amount', 'due_date'],
    subject: 'Admission fee for {{student_name}}',
    sms: 'Dear {{contact_name}}, the admission fee of {{amount}} for {{student_name}} is payable by {{due_date}} to confirm the seat.',
    body:
      'Dear {{contact_name}},\n\n' +
      'The admission fee of {{amount}} for {{student_name}} is payable by {{due_date}} to confirm ' +
      'the seat.\n\n' +
      'You may pay at the school office or through the admission portal.\n\n— {{school_name}}',
  },

  /* ── Exams ─────────────────────────────────────────────────────────────── */
  {
    key: 'exam.timetable_published',
    module: 'exams',
    title: 'Exam timetable published',
    trigger: 'An examination timetable is published to classes.',
    audience: 'parents',
    channels: ['notice', 'push', 'sms', 'email'],
    status: 'planned',
    variables: ['exam_name', 'class', 'from_date'],
    subject: '{{exam_name}} timetable is out',
    sms: 'Dear Parent, the {{exam_name}} timetable for {{class}} is published. Exams begin on {{from_date}}.',
    body:
      'Dear Parent,\n\n' +
      'The timetable for {{exam_name}} ({{class}}) has been published. The examinations begin on ' +
      '{{from_date}}.\n\n' +
      'The full schedule is available in the parent portal and on the class notice board.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'exam.hall_ticket_ready',
    module: 'exams',
    title: 'Hall ticket ready',
    trigger: 'Hall tickets are generated for an examination.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'planned',
    variables: ['student_name', 'exam_name'],
    subject: 'Hall ticket for {{exam_name}}',
    sms: 'Dear Parent, the {{exam_name}} hall ticket for {{student_name}} is ready in the parent portal. Please carry a printout.',
    body:
      'Dear Parent,\n\n' +
      'The hall ticket for {{student_name}} for {{exam_name}} is available in the parent portal.\n\n' +
      'Please download it and send a printout with {{student_name}} on every examination day.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'exam.result_published',
    module: 'exams',
    title: 'Result published',
    trigger: 'Results are published for an examination.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'live',
    firesFrom: 'Exams → Publish results',
    variables: ['student_name', 'exam_name'],
    subject: '{{exam_name}} result for {{student_name}}',
    sms: 'Dear Parent, the {{exam_name}} result for {{student_name}} has been published. Please check the parent portal.',
    body:
      'Dear Parent,\n\n' +
      'The result of {{exam_name}} for {{student_name}} has been published and may be viewed in ' +
      'the parent portal.\n\n' +
      'Please speak to the class teacher if you would like to discuss it.\n\n— {{school_name}}',
  },
  {
    key: 'exam.marks_entry_due',
    module: 'exams',
    title: 'Marks entry pending',
    trigger: 'A marks-entry deadline is approaching and entry is incomplete.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'live',
    firesFrom: 'Scheduled sweep → Communication → Alerts',
    variables: ['staff_name', 'exam_name', 'due_date'],
    subject: 'Marks entry pending for {{exam_name}}',
    sms: 'Dear {{staff_name}}, marks for {{exam_name}} are due by {{due_date}} and your entry is incomplete.',
    body:
      'Dear {{staff_name}},\n\n' +
      'Marks for {{exam_name}} are due by {{due_date}}, and some of your subjects are still ' +
      'incomplete.\n\nPlease finish the entry in Exams → Marks.',
  },

  /* ── Transport ─────────────────────────────────────────────────────────── */
  {
    key: 'transport.route_assigned',
    module: 'transport',
    title: 'Bus route assigned',
    trigger: 'A student is assigned to a route and stop.',
    audience: 'parents',
    channels: ['sms', 'email', 'whatsapp'],
    status: 'live',
    firesFrom: 'Transport → Assign',
    variables: ['student_name', 'route_name', 'stop_name', 'from_date'],
    subject: 'Transport for {{student_name}}',
    sms: 'Dear Parent, {{student_name}} is assigned to route {{route_name}}, stop {{stop_name}}, from {{from_date}}.',
    body:
      'Dear Parent,\n\n' +
      '{{student_name}} has been assigned to route {{route_name}}, boarding at {{stop_name}}, with ' +
      'effect from {{from_date}}.\n\n' +
      'Pick-up and drop timings are shown in the parent portal. Transport fees, where applicable, ' +
      'will appear with the next instalment.\n\n— {{school_name}}',
  },
  {
    key: 'transport.stop_changed',
    module: 'transport',
    title: 'Stop or route changed',
    trigger: 'A student’s route or stop is changed.',
    audience: 'parents',
    channels: ['sms', 'push', 'whatsapp'],
    status: 'planned',
    variables: ['student_name', 'route_name', 'stop_name', 'from_date'],
    subject: 'Transport change for {{student_name}}',
    sms: 'Dear Parent, from {{from_date}} {{student_name}} will travel on route {{route_name}} and board at {{stop_name}}.',
    body:
      'Dear Parent,\n\n' +
      'With effect from {{from_date}}, {{student_name}} will travel on route {{route_name}} and ' +
      'board at {{stop_name}}.\n\n' +
      'Please make sure {{student_name}} knows the new stop before the first day of the change.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'transport.vehicle_delayed',
    module: 'transport',
    title: 'Bus running late',
    trigger: 'A trip is marked delayed by the transport desk.',
    audience: 'parents',
    channels: ['sms', 'push', 'whatsapp'],
    status: 'planned',
    variables: ['route_name', 'minutes', 'date'],
    subject: 'Route {{route_name}} is running late',
    sms: 'Dear Parent, route {{route_name}} is running about {{minutes}} minutes late today. Please wait at the stop.',
    body:
      'Dear Parent,\n\n' +
      'Route {{route_name}} is running approximately {{minutes}} minutes behind schedule on ' +
      '{{date}}.\n\n' +
      'Please make sure your child waits at the stop rather than making their own way.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'transport.student_boarded',
    module: 'transport',
    title: 'Boarded / alighted',
    trigger: 'A student is scanned onto or off the bus.',
    audience: 'parents',
    channels: ['push', 'sms'],
    status: 'planned',
    variables: ['student_name', 'stop_name', 'time'],
    subject: '{{student_name}} boarded the bus',
    sms: 'Dear Parent, {{student_name}} boarded at {{stop_name}} at {{time}}.',
    body: 'Dear Parent,\n\n{{student_name}} boarded the school bus at {{stop_name}} at {{time}}.\n\n— {{school_name}}',
  },
  {
    key: 'transport.document_expiry',
    module: 'transport',
    title: 'Vehicle document expiring',
    trigger: 'Insurance, fitness, permit or PUC is close to expiry.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'live',
    firesFrom: 'The nightly sweep',
    variables: ['vehicle_number', 'document_name', 'expiry_date'],
    subject: '{{document_name}} for {{vehicle_number}} expires on {{expiry_date}}',
    sms: '{{document_name}} for vehicle {{vehicle_number}} expires on {{expiry_date}}. Please arrange the renewal.',
    body:
      'The {{document_name}} for vehicle {{vehicle_number}} expires on {{expiry_date}}.\n\n' +
      'A bus running on an expired document is off the road the moment it is stopped — please ' +
      'arrange the renewal and upload the new copy in Transport → Vehicles.',
  },

  /* ── Library ───────────────────────────────────────────────────────────── */
  {
    key: 'library.book_issued',
    module: 'library',
    title: 'Book issued',
    trigger: 'A book is issued to a member.',
    audience: 'students',
    channels: ['push', 'sms'],
    status: 'live',
    firesFrom: 'Library → Circulation',
    variables: ['member_name', 'book_title', 'due_date'],
    subject: '{{book_title}} issued',
    sms: 'Dear {{member_name}}, "{{book_title}}" has been issued to you and is due back on {{due_date}}.',
    body:
      'Dear {{member_name}},\n\n' +
      '“{{book_title}}” has been issued to you from the school library and is due back on ' +
      '{{due_date}}.\n\n— {{school_name}}',
  },
  {
    key: 'library.due_reminder',
    module: 'library',
    title: 'Book due back',
    trigger: 'A loan is approaching its return date.',
    audience: 'students',
    channels: ['push', 'sms'],
    status: 'live',
    firesFrom:
      'The library sweeper — /api/library/notifications-dispatch, deduped by library_notification_log',
    variables: ['member_name', 'book_title', 'due_date'],
    subject: '“{{book_title}}” is due on {{due_date}}',
    sms: 'Dear {{member_name}}, "{{book_title}}" is due back on {{due_date}}. Please return or renew it.',
    body:
      'Dear {{member_name}},\n\n' +
      '“{{book_title}}” is due back at the library on {{due_date}}.\n\n' +
      'Please return it, or ask the librarian to renew it if you need longer.\n\n— {{school_name}}',
  },
  {
    key: 'library.overdue_fine',
    module: 'library',
    title: 'Book overdue',
    trigger: 'A loan passes its return date.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'live',
    firesFrom:
      'The library sweeper — /api/library/notifications-dispatch, deduped by library_notification_log',
    variables: ['member_name', 'book_title', 'due_date', 'amount'],
    subject: '“{{book_title}}” is overdue',
    sms: 'Dear Parent, "{{book_title}}" issued to {{member_name}} was due on {{due_date}}. A fine of {{amount}} applies.',
    body:
      'Dear Parent,\n\n' +
      '“{{book_title}}”, issued to {{member_name}}, was due back on {{due_date}} and is still ' +
      'with you. A fine of {{amount}} has accrued so far.\n\n' +
      'Please return it to the library to stop the fine from growing.\n\n— {{school_name}}',
  },
  {
    key: 'library.book_returned',
    module: 'library',
    title: 'Book returned',
    trigger: 'A loan is closed at the library counter.',
    audience: 'students',
    channels: ['push'],
    status: 'live',
    firesFrom: 'Library → Circulation',
    variables: ['member_name', 'book_title', 'date'],
    subject: '“{{book_title}}” returned',
    sms: 'Dear {{member_name}}, "{{book_title}}" was returned on {{date}}. Thank you.',
    body: 'Dear {{member_name}},\n\n“{{book_title}}” was returned on {{date}} and your account is clear for it.\n\n— {{school_name}}',
  },
  {
    key: 'library.reservation_ready',
    module: 'library',
    title: 'Reserved book available',
    trigger: 'A reserved title comes back on the shelf.',
    audience: 'students',
    channels: ['push', 'sms'],
    status: 'planned',
    variables: ['member_name', 'book_title', 'due_date'],
    subject: '“{{book_title}}” is waiting for you',
    sms: 'Dear {{member_name}}, "{{book_title}}" that you reserved is now available. Please collect it by {{due_date}}.',
    body:
      'Dear {{member_name}},\n\n' +
      '“{{book_title}}”, which you reserved, is now available at the library counter.\n\n' +
      'Please collect it by {{due_date}}, after which it goes to the next person waiting.\n\n' +
      '— {{school_name}}',
  },

  /* ── Health ────────────────────────────────────────────────────────────── */
  {
    key: 'health.incident_alert',
    module: 'health',
    title: 'Health incident',
    trigger: 'A major or serious incident is recorded for a student.',
    audience: 'parents',
    channels: ['sms', 'whatsapp', 'email', 'push'],
    status: 'live',
    firesFrom: 'Health → Incidents',
    variables: ['student_name', 'date', 'time'],
    /**
     * Deliberately says almost nothing about what happened. A parent reading
     * a diagnosis off a phone screen is the wrong way to learn it — this exists
     * to get them on the telephone within the minute, not to inform them.
     */
    subject: 'Please contact the school about {{student_name}}',
    sms: 'Dear Parent, {{student_name}} needed attention at the school clinic at {{time}} on {{date}}. Please call the school office immediately.',
    body:
      'Dear Parent,\n\n' +
      '{{student_name}} was attended to at the school clinic at {{time}} on {{date}}.\n\n' +
      'Please telephone the school office immediately — the nurse will explain what happened and ' +
      'what is needed.\n\n— {{school_name}}',
  },
  {
    key: 'health.immunization_due',
    module: 'health',
    title: 'Immunisation due',
    trigger: 'A vaccination on the student’s schedule falls due.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'live',
    firesFrom: 'Scheduled sweep → Communication → Alerts',
    variables: ['student_name', 'vaccine_name', 'due_date'],
    subject: 'Immunisation due for {{student_name}}',
    sms: 'Dear Parent, the {{vaccine_name}} for {{student_name}} is due on {{due_date}}. Please share the record with the school clinic.',
    body:
      'Dear Parent,\n\n' +
      'Our records show that the {{vaccine_name}} for {{student_name}} is due on {{due_date}}.\n\n' +
      'Please arrange it with your doctor and send a copy of the record to the school clinic so ' +
      'the file stays up to date.\n\n— {{school_name}}',
  },
  {
    key: 'health.checkup_scheduled',
    module: 'health',
    title: 'Medical check-up scheduled',
    trigger: 'A school health check-up is scheduled for a class.',
    audience: 'parents',
    channels: ['notice', 'sms', 'email'],
    status: 'planned',
    variables: ['class', 'date'],
    subject: 'Health check-up on {{date}}',
    sms: 'Dear Parent, a health check-up for {{class}} is scheduled on {{date}} at school. No action is needed from you.',
    body:
      'Dear Parent,\n\n' +
      'A routine health check-up for {{class}} will be held in school on {{date}}.\n\n' +
      'The findings will be recorded in your child’s health file and shared with you if anything ' +
      'needs attention. Please tell the class teacher if you do not wish your child to take part.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'health.medication_given',
    module: 'health',
    title: 'Medicine administered',
    trigger: 'The clinic administers medication to a student.',
    audience: 'parents',
    channels: ['sms', 'push'],
    status: 'planned',
    variables: ['student_name', 'time', 'date'],
    subject: 'Medicine given to {{student_name}}',
    sms: 'Dear Parent, {{student_name}} was given the medicine you left with the clinic at {{time}} on {{date}}.',
    body:
      'Dear Parent,\n\n' +
      'The medicine you left with the school clinic was given to {{student_name}} at {{time}} on ' +
      '{{date}}, as instructed.\n\n— {{school_name}}',
  },

  /* ── Discipline ────────────────────────────────────────────────────────── */
  {
    key: 'discipline.incident_logged',
    module: 'discipline',
    title: 'Discipline incident recorded',
    trigger: 'An incident is recorded against a student.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'live',
    firesFrom: 'Discipline → Incidents',
    variables: ['student_name', 'date'],
    subject: 'About {{student_name}}',
    sms: 'Dear Parent, an incident involving {{student_name}} was recorded on {{date}}. Please contact the class teacher.',
    body:
      'Dear Parent,\n\n' +
      'An incident involving {{student_name}} was recorded on {{date}}.\n\n' +
      'Please speak to the class teacher, who will explain what happened. We would rather discuss ' +
      'it with you than write it down here.\n\n— {{school_name}}',
  },
  {
    key: 'discipline.action_recorded',
    module: 'discipline',
    title: 'Disciplinary action taken',
    trigger: 'An action is recorded against an incident.',
    audience: 'parents',
    channels: ['sms', 'email'],
    status: 'live',
    firesFrom: 'Discipline → Incidents',
    variables: ['student_name', 'date'],
    subject: 'Action recorded for {{student_name}}',
    sms: 'Dear Parent, the school has recorded an action regarding {{student_name}} on {{date}}. Please contact the office for details.',
    body:
      'Dear Parent,\n\n' +
      'Following the incident involving {{student_name}}, the school has recorded its decision on ' +
      '{{date}}.\n\n' +
      'Please contact the office, where the details will be explained to you in person.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'discipline.counselling_scheduled',
    module: 'discipline',
    title: 'Counselling session scheduled',
    trigger: 'A counselling session is booked for a student.',
    audience: 'parents',
    channels: ['sms', 'email'],
    status: 'planned',
    variables: ['student_name', 'date', 'time'],
    subject: 'Counselling session for {{student_name}}',
    sms: 'Dear Parent, a counselling session for {{student_name}} is scheduled on {{date}} at {{time}}.',
    body:
      'Dear Parent,\n\n' +
      'A session with the school counsellor has been arranged for {{student_name}} on {{date}} at ' +
      '{{time}}.\n\n' +
      'Please tell the office if the time does not suit, and we will move it.\n\n— {{school_name}}',
  },

  /* ── Academics ─────────────────────────────────────────────────────────── */
  {
    key: 'academics.homework_posted',
    module: 'academics',
    title: 'Homework posted',
    trigger: 'Homework is published for a class.',
    audience: 'parents',
    channels: ['push', 'notice'],
    status: 'planned',
    variables: ['class', 'subject', 'due_date'],
    subject: 'Homework for {{class}}',
    sms: 'Dear Parent, {{subject}} homework has been posted for {{class}}, to be submitted by {{due_date}}.',
    body:
      'Dear Parent,\n\n' +
      '{{subject}} homework has been posted for {{class}} and is to be submitted by {{due_date}}.\n\n' +
      'The details are in the parent portal.\n\n— {{school_name}}',
  },
  {
    key: 'academics.timetable_changed',
    module: 'academics',
    title: 'Timetable changed',
    trigger: 'A class timetable is republished.',
    audience: 'parents',
    channels: ['push', 'notice', 'sms'],
    status: 'planned',
    variables: ['class', 'from_date'],
    subject: 'Timetable change for {{class}}',
    sms: 'Dear Parent, the timetable for {{class}} changes from {{from_date}}. Please check the parent portal.',
    body:
      'Dear Parent,\n\n' +
      'The timetable for {{class}} has been revised with effect from {{from_date}}.\n\n' +
      'The new one is in the parent portal — please check the days on which books need to change.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'academics.holiday_announced',
    module: 'academics',
    title: 'Holiday announced',
    trigger: 'A holiday is added to the school calendar.',
    audience: 'all',
    channels: ['notice', 'push', 'sms', 'whatsapp'],
    status: 'live',
    firesFrom:
      'The school calendar — features/calendar/actions.ts, when an event is marked as closing the school',
    variables: ['date', 'reason', 'school_name'],
    subject: 'School closed on {{date}}',
    sms: 'Dear Parent, the school will remain closed on {{date}} on account of {{reason}}. — {{school_name}}',
    body:
      'Dear Parent,\n\n' +
      'The school will remain closed on {{date}} on account of {{reason}}.\n\n' +
      'Classes resume as usual the following working day.\n\n— {{school_name}}',
  },
  {
    key: 'academics.ptm_scheduled',
    module: 'academics',
    title: 'Parent-teacher meeting',
    trigger: 'A parent-teacher meeting is scheduled for a class.',
    audience: 'parents',
    channels: ['sms', 'email', 'notice', 'whatsapp'],
    status: 'planned',
    variables: ['class', 'date', 'time'],
    subject: 'Parent-teacher meeting on {{date}}',
    sms: 'Dear Parent, the parent-teacher meeting for {{class}} is on {{date}} at {{time}}. Your presence is requested.',
    body:
      'Dear Parent,\n\n' +
      'The parent-teacher meeting for {{class}} will be held on {{date}} at {{time}} in school.\n\n' +
      'Please make it if you possibly can — it is the one occasion in the term when every ' +
      'teacher who teaches your child is in the same room.\n\n— {{school_name}}',
  },
  {
    key: 'academics.syllabus_published',
    module: 'academics',
    title: 'Syllabus published',
    trigger: 'A term syllabus is published for a class.',
    audience: 'parents',
    channels: ['notice', 'push', 'email'],
    status: 'planned',
    variables: ['class', 'academic_year'],
    subject: 'Syllabus for {{class}}',
    sms: 'Dear Parent, the syllabus for {{class}} for {{academic_year}} has been published in the parent portal.',
    body:
      'Dear Parent,\n\n' +
      'The syllabus for {{class}} for the year {{academic_year}} has been published and is ' +
      'available in the parent portal.\n\n— {{school_name}}',
  },

  /* ── Portal & logins ───────────────────────────────────────────────────── */
  {
    key: 'portal.parent_login',
    module: 'portal',
    title: 'Parent portal login',
    trigger: 'A parent portal account is created or its password is reset.',
    audience: 'parents',
    channels: ['sms', 'email'],
    status: 'live',
    firesFrom: 'Settings → Parents & portal logins',
    variables: ['school_code', 'username', 'password'],
    /**
     * All three of school code, username and password are in the body on
     * purpose: a message carrying two of them generates a telephone call, and
     * the code costs one variable.
     */
    subject: 'Your {{school_name}} parent portal login',
    sms: 'Dear Parent, your school portal login for {{school_code}} is {{username}} and password is {{password}}. Sign in and change it. Do not share this message.',
    body:
      'Dear Parent,\n\n' +
      '{{school_name}} has created a parent portal account for you.\n\n' +
      'School code: {{school_code}}\nUsername: {{username}}\nPassword: {{password}}\n\n' +
      'Please sign in and change the password. Do not share this message.\n\n— {{school_name}}',
  },
  {
    key: 'portal.student_login',
    module: 'portal',
    title: 'Student portal login',
    trigger: 'A student portal account is created.',
    audience: 'students',
    channels: ['sms', 'email'],
    status: 'planned',
    variables: ['school_code', 'username', 'password', 'student_name'],
    subject: 'Your {{school_name}} student login',
    sms: 'Dear Student, your school portal login for {{school_code}} is {{username}} and password is {{password}}. Sign in and change it. Do not share this message.',
    body:
      'Dear {{student_name}},\n\n' +
      'A student portal account has been created for you.\n\n' +
      'School code: {{school_code}}\nUsername: {{username}}\nPassword: {{password}}\n\n' +
      'Please sign in and change the password. Do not share this message.\n\n— {{school_name}}',
  },
  {
    key: 'portal.password_reset',
    module: 'portal',
    title: 'Password reset',
    trigger: 'A portal password is reset by the office or by the holder.',
    audience: 'all',
    channels: ['sms', 'email'],
    status: 'planned',
    variables: ['username', 'password', 'school_code'],
    subject: 'Your password has been reset',
    sms: 'Your {{school_code}} portal password for {{username}} has been reset to {{password}}. Sign in and change it. Do not share this message.',
    body:
      'Your portal password has been reset.\n\n' +
      'School code: {{school_code}}\nUsername: {{username}}\nNew password: {{password}}\n\n' +
      'Please sign in and change it straight away. If you did not ask for this, telephone the ' +
      'school office at once.\n\n— {{school_name}}',
  },
  {
    key: 'portal.login_otp',
    module: 'portal',
    title: 'Sign-in OTP',
    trigger: 'A one-time sign-in code is requested on the portal or the mobile app.',
    audience: 'all',
    channels: ['sms', 'email'],
    status: 'live',
    firesFrom: 'Sign in with a code — lib/auth/auth-challenge.ts',
    /**
     * ── Why this one's text will never be taken from this screen ───────────
     * It is the one `live` entry whose wording is not merely "held in its own
     * module for now". It cannot move here, and the text below is printed so a
     * school can READ what it sends — not so it can change it.
     *
     * The SMS body is matched by the carrier against a DLT registration,
     * character for character outside the variables, and under `authKey` that
     * registration is the PLATFORM's (0492) — precisely so somebody locked out
     * of a school that has registered nothing still receives a code. A body
     * edited here and sent under the platform's template id is accepted by the
     * gateway, dropped by the carrier, and logged `sent`: the exact failure
     * `lib/messaging/send.ts` is written to make unspellable, aimed at the one
     * message whose silence locks a person out of the product.
     *
     * Nor could it travel through `fireAlert`. That resolves an AUDIENCE out of
     * the roll and sends to their stored contacts; a challenge goes to the one
     * destination somebody typed, which has been matched against the account —
     * and it queues, where `enqueue`'s own kick is throttled to one in three
     * seconds and falls back to a five-minute schedule. A code that arrives
     * after the person gives up is a broken login, not a late notice.
     *
     * So the text lives in `features/auth/otp-template.ts`, beside the DLT
     * template a school pastes into the operator's portal, and the two are
     * written as one thing. Keep these strings in step with it by hand.
     *
     * ── What the text may say ──────────────────────────────────────────────
     * The code and its lifetime, nothing else. An OTP message that names the
     * school is also the user's assurance the code belongs HERE — a bare
     * "your code is 123456" is exactly what a phisher would send.
     */
    variables: ['otp_code', 'valid_minutes'],
    subject: '{{otp_code}} is your sign-in code',
    sms: '{{otp_code}} is your {{school_name}} sign-in code. It expires in {{valid_minutes}} minutes. If you are not signing in, ignore this message and tell the office.',
    body:
      'Somebody asked for a code to sign in to your {{school_name}} account.\n\n' +
      'Your code is: {{otp_code}}\n\n' +
      'Type it on the page you started from. It expires in {{valid_minutes}} minutes and can be ' +
      'used once.\n\n' +
      'If this was not you, no action is needed — nobody can sign in without this code. ' +
      'Do not give this code to anyone, including anyone claiming to be from the school.',
  },

  /* ── Stores & purchases ────────────────────────────────────────────────── */
  {
    key: 'inventory.low_stock',
    module: 'inventory',
    title: 'Stock running low',
    trigger: 'An item falls below its reorder level.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'live',
    firesFrom: 'Inventory → Stock',
    variables: ['item_name', 'quantity', 'reorder_level'],
    subject: '{{item_name}} is running low',
    sms: '{{item_name}} is down to {{quantity}}, below the reorder level of {{reorder_level}}.',
    body:
      '{{item_name}} is down to {{quantity}}, below its reorder level of {{reorder_level}}.\n\n' +
      'Open Inventory → Items to raise an indent before it runs out.',
  },
  {
    key: 'inventory.item_issued',
    module: 'inventory',
    title: 'Item issued',
    trigger: 'Stock is issued to a person or a department.',
    audience: 'staff',
    channels: ['push'],
    status: 'planned',
    variables: ['item_name', 'quantity', 'recipient_name', 'date'],
    subject: '{{item_name}} issued to {{recipient_name}}',
    sms: '{{quantity}} of {{item_name}} was issued to {{recipient_name}} on {{date}}.',
    body: '{{quantity}} of {{item_name}} was issued to {{recipient_name}} on {{date}} and booked out of stores.',
  },
  {
    key: 'purchase.order_approved',
    module: 'inventory',
    title: 'Purchase order approved',
    trigger: 'A purchase order passes its final approval.',
    audience: 'staff',
    channels: ['push', 'email'],
    status: 'planned',
    variables: ['reference', 'amount', 'supplier_name'],
    subject: 'Purchase order {{reference}} approved',
    sms: 'Purchase order {{reference}} for {{amount}} to {{supplier_name}} has been approved.',
    body:
      'Purchase order {{reference}} for {{amount}}, placed with {{supplier_name}}, has been ' +
      'approved and may now be sent to the supplier.',
  },

  /* ── Payroll ───────────────────────────────────────────────────────────── */
  {
    key: 'payroll.payslip_ready',
    module: 'payroll',
    title: 'Payslip available',
    trigger: 'A payroll run is finalised.',
    audience: 'staff',
    channels: ['email', 'push'],
    status: 'live',
    firesFrom: 'Payroll → Runs',
    variables: ['staff_name', 'month'],
    subject: 'Payslip for {{month}}',
    sms: 'Dear {{staff_name}}, your payslip for {{month}} is available in the staff portal.',
    body:
      'Dear {{staff_name}},\n\n' +
      'Your payslip for {{month}} has been generated and is available in the staff portal.\n\n' +
      'Please raise anything that looks wrong with the accounts office within seven days.\n\n' +
      '— {{school_name}}',
  },
  {
    key: 'payroll.salary_credited',
    module: 'payroll',
    title: 'Salary credited',
    trigger: 'A payroll run is marked paid.',
    audience: 'staff',
    channels: ['sms', 'push'],
    status: 'live',
    firesFrom: 'Payroll → Runs',
    variables: ['staff_name', 'month', 'amount'],
    subject: 'Salary for {{month}} credited',
    sms: 'Dear {{staff_name}}, your salary of {{amount}} for {{month}} has been credited to your account.',
    body:
      'Dear {{staff_name}},\n\n' +
      'Your salary of {{amount}} for {{month}} has been released to your bank account. The payslip ' +
      'is in the staff portal.\n\n— {{school_name}}',
  },

  /* -------------------------------------------------------------------------- */
  /* Help desk (0547)                                                           */
  /*                                                                            */
  /* Five of these are family- or staff-facing acknowledgements, and the split   */
  /* between them is which side of the desk is waiting. A school that arms all   */
  /* five has closed the loop a paper complaints book never could: the family    */
  /* is told it arrived, told when somebody answered, and told when it was done. */
  /*                                                                            */
  /* `helpdesk.ticket_raised` is deliberately NOT fired for a ticket a staff     */
  /* member raises about themselves. A colleague does not need an SMS saying     */
  /* their own request exists; the in-app bell already carries it, and a school  */
  /* that pays per message should not be billed for telling somebody what they   */
  /* just did.                                                                  */
  /* -------------------------------------------------------------------------- */

  {
    key: 'helpdesk.ticket_raised',
    module: 'helpdesk',
    title: 'Request received',
    trigger: 'A family raises a request on the help desk.',
    audience: 'parents',
    // No SMS by default. An acknowledgement is the least urgent message the desk
    // sends, and a school paying per message should opt INTO paying for it.
    channels: ['email', 'push'],
    status: 'live',
    firesFrom: 'Help Desk → parent portal',
    variables: ['ticket_no', 'subject', 'queue_name', 'school_name'],
    subject: 'We have your request ({{ticket_no}})',
    sms: 'We have received your request {{ticket_no}} about {{subject}}. We will come back to you. — {{school_name}}',
    body:
      'Dear Parent,\n\n' +
      'We have your request and given it the reference {{ticket_no}}.\n\n' +
      '{{subject}}\n\n' +
      'It has gone to {{queue_name}}. You can follow it, and reply to us, in the ' +
      'parent portal under Help Desk.\n\n— {{school_name}}',
  },
  {
    key: 'helpdesk.ticket_replied',
    module: 'helpdesk',
    title: 'The school answered',
    trigger: 'Somebody at the school replies on a family’s request.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'live',
    firesFrom: 'Help Desk → a reply',
    variables: ['ticket_no', 'subject', 'school_name'],
    subject: 'A reply on {{ticket_no}}',
    sms: 'There is a reply on your request {{ticket_no}}. Please check the parent portal. — {{school_name}}',
    body:
      'Dear Parent,\n\n' +
      'Somebody at the school has replied on your request {{ticket_no}} — {{subject}}.\n\n' +
      'Open the parent portal under Help Desk to read it and to answer.\n\n— {{school_name}}',
  },
  {
    key: 'helpdesk.ticket_resolved',
    module: 'helpdesk',
    title: 'Request closed',
    trigger: 'A request is moved to a status the school counts as finished.',
    audience: 'parents',
    channels: ['sms', 'email', 'push'],
    status: 'live',
    firesFrom: 'Help Desk → status change',
    variables: ['ticket_no', 'subject', 'status_name', 'school_name'],
    subject: '{{ticket_no}} is {{status_name}}',
    sms: 'Your request {{ticket_no}} is now {{status_name}}. If it is not settled, reply in the portal. — {{school_name}}',
    body:
      'Dear Parent,\n\n' +
      'Your request {{ticket_no}} — {{subject}} — has been marked {{status_name}}.\n\n' +
      // The sentence that matters: it tells the family the door is still open,
      // and replying is genuinely what reopens it (a database trigger does it).
      'If the matter is not settled, reply on it in the parent portal and it will ' +
      'come straight back to us.\n\n— {{school_name}}',
  },
  {
    key: 'helpdesk.ticket_assigned',
    module: 'helpdesk',
    title: 'A ticket was given to you',
    trigger: 'A help-desk ticket is assigned to a member of staff.',
    audience: 'staff',
    channels: ['email', 'push'],
    status: 'live',
    firesFrom: 'Help Desk → assign',
    variables: ['ticket_no', 'subject', 'priority', 'queue_name', 'school_name'],
    subject: '{{ticket_no}} is yours',
    sms: '{{ticket_no}} ({{priority}}) has been assigned to you: {{subject}}. — {{school_name}}',
    body:
      'Dear Colleague,\n\n' +
      '{{ticket_no}} has been assigned to you.\n\n' +
      '{{subject}}\n' +
      'Queue: {{queue_name}}\n' +
      'Priority: {{priority}}\n\n' +
      'Open the Help Desk to reply or to move it on.\n\n— {{school_name}}',
  },
  {
    key: 'helpdesk.ticket_reopened',
    module: 'helpdesk',
    title: 'A finished request came back',
    trigger: 'Whoever raised a finished request replies on it, which reopens it.',
    audience: 'staff',
    channels: ['email', 'push'],
    status: 'live',
    firesFrom: 'Help Desk → a requester’s reply',
    variables: ['ticket_no', 'subject', 'queue_name', 'school_name'],
    subject: '{{ticket_no}} has been reopened',
    sms: '{{ticket_no}} was reopened by the person who raised it: {{subject}}. — {{school_name}}',
    body:
      'Dear Colleague,\n\n' +
      '{{ticket_no}} had been marked finished, and the person who raised it has ' +
      'replied — so it is open again.\n\n' +
      '{{subject}}\n' +
      'Queue: {{queue_name}}\n\n' +
      'Worth reading what they said before closing it a second time.\n\n— {{school_name}}',
  },
  {
    key: 'helpdesk.ticket_overdue',
    module: 'helpdesk',
    title: 'Requests past their promised date',
    trigger:
      'A daily sweep finds open tickets whose resolution target has passed. Only ' +
      'queues with a target set are counted — a queue that promises nothing is ' +
      'never late.',
    audience: 'staff',
    channels: ['email', 'push'],
    status: 'live',
    firesFrom: 'The alert sweep',
    variables: ['ticket_no', 'subject', 'queue_name', 'overdue_by', 'school_name'],
    subject: '{{ticket_no}} is past its date',
    sms: '{{ticket_no}} is {{overdue_by}} past its promised date: {{subject}}. — {{school_name}}',
    body:
      'Dear Colleague,\n\n' +
      '{{ticket_no}} is {{overdue_by}} past the date this school promised for it.\n\n' +
      '{{subject}}\n' +
      'Queue: {{queue_name}}\n\n' +
      'Either finish it or tell the person waiting what is happening — the second ' +
      'one is usually what they want.\n\n— {{school_name}}',
  },
];

/* -------------------------------------------------------------------------- */
/* Which alerts wait for a clock rather than for an event                     */
/* -------------------------------------------------------------------------- */

/**
 * The alerts nothing in the application can trigger.
 *
 * ── Why the distinction is worth naming ───────────────────────────────────
 * Most of this catalogue is a consequence of an act: a receipt is issued, a
 * visitor signs in, leave is approved. The server action that performs the act
 * fires the alert, immediately, and "at 09:00" is meaningless for it — a
 * receipt announced the following morning is not a receipt notification.
 *
 * These are different. Nothing happens in this system on a child's birthday,
 * or on the fourth day of an absence, or thirty days before a bus's insurance
 * lapses; the fact becomes true while nobody is looking. Something has to ask,
 * once a day, what is true now — `/api/communication/alerts-dispatch` — and
 * only for these is `send_hour` a promise anything can keep.
 *
 * The screen reads this list to say which of the two an alert is, because
 * "days before" and "send at" on a rule that fires the instant it happens is a
 * setting a school will configure and then wonder why it was ignored.
 */

export const SCHEDULED_ALERTS = [
  'student.birthday',
  'staff.birthday',
  'attendance.continuous_absence',
  'attendance.monthly_summary',
  'transport.document_expiry',
  'staff.document_expiry',
  'fee.due_reminder',
  'fee.overdue_notice',
  'fee.instalment_due',
  'library.due_reminder',
  'library.overdue_fine',
  'exam.marks_entry_due',
  'health.immunization_due',
  'frontoffice.callback_due',
  'student.document_missing',
  'admission.documents_pending',
  'helpdesk.ticket_overdue',
] as const;

const SCHEDULED = new Set<string>(SCHEDULED_ALERTS);

/** Whether an alert waits for a clock rather than for something happening. */
export function isScheduledAlert(key: string): boolean {
  return SCHEDULED.has(key);
}

/* -------------------------------------------------------------------------- */
/* Reading the catalogue                                                      */
/* -------------------------------------------------------------------------- */

const BY_KEY = new Map(ALERT_EVENTS.map((event) => [event.key, event]));

export function alertEvent(key: string): AlertEvent | null {
  return BY_KEY.get(key) ?? null;
}

/** Every event of one module, in catalogue order. */
export function alertEventsFor(module: AlertModule): AlertEvent[] {
  return ALERT_EVENTS.filter((event) => event.module === module);
}

/** The modules that actually have events, so an empty heading never renders. */
export function alertModules(): AlertModule[] {
  return ALERT_MODULES.filter((module) =>
    ALERT_EVENTS.some((event) => event.module === module),
  );
}

/**
 * The default text for one event on one channel.
 *
 * SMS gets its own sentence; the other four share the body, for the reason
 * given at the top of this file. Returned rather than stored so that a build
 * which improves a sentence improves it for every school that has not edited
 * it — a school that HAS edited it holds its own row and is untouched.
 */
export function defaultContent(
  event: AlertEvent,
  channel: AlertChannel,
): { title: string; body: string } {
  return {
    title: event.subject,
    body: channel === 'sms' ? event.sms : event.body,
  };
}

/**
 * The name a seeded template gets.
 *
 * `communication_templates` is unique on (school_id, name), so two events whose
 * titles happen to match — "Leave approved" for a student and for a staff
 * member — would collide on the second insert and lose the text. The channel
 * and the module disambiguate, and the result still reads as English in the
 * picker.
 */
export function defaultTemplateName(event: AlertEvent, channel: AlertChannel): string {
  const channelLabel = channel === 'sms' ? 'SMS' : channel === 'whatsapp' ? 'WhatsApp' : channel;
  return `${ALERT_MODULE_LABELS[event.module].label} · ${event.title} (${channelLabel})`;
}

/**
 * The body as it must be REGISTERED, rather than as it is sent.
 *
 * An Indian operator does not store `{{amount}}`; it stores `{#var#}` and
 * matches everything around it character for character. A school pasting our
 * sent-form text into the DLT portal registers a template that can never match
 * a real message — the registration is accepted, the messages are dropped, and
 * nothing anywhere says why. So the screen prints this instead, and the
 * conversion happens once, here.
 */
export function dltForm(text: string): string {
  return text.replace(/\{\{\s*[\w.]+\s*\}\}/g, '{#var#}');
}

/** SMS is metered in 160-character units; a school should see when it spills. */
export function smsSegments(text: string): number {
  return Math.max(1, Math.ceil(text.length / 160));
}

/** How many of the catalogue this build actually fires. Printed on the screen. */
export function alertCoverage(): { live: number; total: number } {
  return {
    live: ALERT_EVENTS.filter((event) => event.status === 'live').length,
    total: ALERT_EVENTS.length,
  };
}
