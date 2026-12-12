/**
 * Which messages go first when there are a million of them.
 *
 * ── Why this is a ladder and not a queue per level ────────────────────────
 * A school of 2,000 children queues 40,000 messages before breakfast: the fee
 * reminder run, yesterday's absentees, six birthdays. Somewhere in that morning
 * a child is taken ill, or the school shuts for a flood warning, and that
 * message must not be the 39,998th thing a gateway is asked to send.
 *
 * So every row in `message_outbox` carries a rung, and the claim orders by it.
 * One index, one order, no separate queues to keep in step:
 *
 *   1  OTP, emergency, school closed    seconds
 *   3  absent today, fee due today      minutes
 *   5  birthday, reminders, reports     same day
 *
 * The gaps are deliberate. 2 and 4 are free for the day somebody needs to slot
 * something between two rungs without renumbering the two hundred call sites
 * that already sign under the old numbers.
 *
 * ── Why the ladder lives beside the catalogue and not in the database ─────
 * Same argument as `alert-catalogue.ts` itself. A number on the row is a copy
 * of a decision; a number in a column on `communication_alert_rules` would be a
 * copy a school could edit, and the first school to promote its own newsletter
 * to rung 1 would push four hundred other schools' emergencies behind it.
 * Urgency is a property of the KIND of message, and the kinds are in code.
 *
 * ── What is NOT here ──────────────────────────────────────────────────────
 * Nothing about who the message reaches, or when the school wants it sent.
 * `send_hour` is a promise about the clock and is kept by the alerts sweep;
 * this is about the order of a queue that is already full.
 */

/** The rungs. Kept narrow so a typo cannot invent a new one. */
export type MessagePriority = 1 | 2 | 3 | 4 | 5;

/** Same day. What a message is unless there is a reason for it to be sooner. */
export const DEFAULT_PRIORITY: MessagePriority = 5;

/**
 * Seconds.
 *
 * The test for this rung is not "important" — every message in this product is
 * important to somebody. It is: **is the message worthless if it arrives an
 * hour late?** A one-time passcode expires. A closure announcement reaches a
 * parent who has already driven to the school. A bus that was delayed an hour
 * ago has arrived.
 */
const URGENT: ReadonlySet<string> = new Set([
  // Getting in. A passcode behind a birthday greeting is a support call.
  'portal.parent_login',
  'portal.student_login',
  'portal.password_reset',
  // A child is unwell, or is being collected by somebody.
  'health.incident_alert',
  'visitor.student_pickup',
  // The school is shut. Catalogued as a holiday announcement because the
  // calendar makes no distinction (0322: `closes_school` is the flag, and an
  // unscheduled closure is the same row as a planned holiday) — so both ride
  // this rung. A planned holiday announced three weeks early loses nothing by
  // being sent first; a flood warning loses everything by being sent last.
  'academics.holiday_announced',
  // The parent is standing at the stop.
  'transport.vehicle_delayed',
]);

/**
 * Minutes.
 *
 * Today's facts. A parent should learn their child is not in school this
 * morning, and that the money is due this morning, before the working day is
 * over — but nobody is harmed by fifteen minutes.
 */
const TODAY: ReadonlySet<string> = new Set([
  'attendance.student_absent',
  'attendance.late_arrival',
  'fee.due_reminder',
  'fee.instalment_due',
  'fee.overdue_notice',
  'fee.payment_received',
  'fee.payment_failed',
  'fee.cheque_bounced',
  'fee.challan_ready',
  'student.leave_approved',
  'student.leave_rejected',
  'student.leave_cancelled',
  'staff.leave_applied',
  'staff.leave_approved',
  'staff.leave_rejected',
  'staff.leave_cancelled',
  'staff.missing_punch',
  'visitor.checked_in',
  'visitor.checked_out',
  'visitor.gate_pass',
  'transport.student_boarded',
  'transport.stop_changed',
  'exam.result_published',
  'exam.hall_ticket_ready',
  'admission.offer_made',
  'admission.fee_payment_link',
  'admission.interview_scheduled',
  'library.reservation_ready',
  'health.medication_given',
  'discipline.incident_logged',
  'academics.timetable_changed',
  'frontoffice.complaint_logged',
  'frontoffice.complaint_resolved',
  'frontoffice.callback_due',
  'payroll.salary_credited',
]);

/**
 * The rung for one automatic alert, by its catalogue key.
 *
 * An event this build has never heard of gets the default rather than an error:
 * a school's saved rules key on a string, and an alert added by a newer deploy
 * must queue at all rather than not queue.
 */
export function alertPriority(eventKey: string): MessagePriority {
  if (URGENT.has(eventKey)) return 1;
  if (TODAY.has(eventKey)) return 3;
  return DEFAULT_PRIORITY;
}

/**
 * The rung for any message, by the `purpose` it is logged under.
 *
 * `purpose` is the string that already travels with every send — `alert.<key>`
 * for an automatic alert, `admission.login` for a credential, `campaign.<id>`
 * for something a person composed. Reading the rung off it means a caller that
 * has a purpose never has to think about a number.
 */
export function purposePriority(purpose: string): MessagePriority {
  if (purpose.startsWith('alert.')) return alertPriority(purpose.slice('alert.'.length));

  // A credential, wherever it was minted. These are all "the person is looking
  // at a screen waiting for it".
  if (/(^|\.)(login|password|otp|credential)/.test(purpose)) return 1;

  return DEFAULT_PRIORITY;
}

/** What a rung means, for a screen that shows one. */
export const PRIORITY_LABELS: Record<MessagePriority, string> = {
  1: 'Urgent — sent first, always',
  2: 'Urgent',
  3: 'Today',
  4: 'Soon',
  5: 'Same day',
};
