import type { RevertPromotionsResult } from '@/types/database';

/**
 * What a table holding a child back is called to the person reading the toast.
 *
 * The names come from the database, so an unmapped one still reads sensibly
 * rather than blank — a table added in a later migration will start blocking
 * undos on the day it ships, and it should not need this map edited to say so.
 *
 * Shared by the class-by-class undo and the whole-school one, so the two never
 * describe the same refusal in different words.
 */
const HOLDER_LABELS: Record<string, string> = {
  admission_enquiries: 'an admission enquiry',
  attendance: 'attendance',
  biometric_enrolments: 'a biometric enrolment',
  exam_marks: 'exam marks',
  fee_challans: 'challans',
  fee_payment_orders: 'online payments',
  fee_receipts: 'receipts',
  fee_refunds: 'refunds',
  issued_documents: 'issued documents',
  student_attendance_punches: 'attendance punches',
  student_documents: 'documents',
  student_exits: 'an exit record',
  student_external_siblings: 'sibling records',
  student_fee_concessions: 'fee concessions',
  student_health_checkups: 'health checkups',
  student_incidents: 'incident records',
  student_leave_requests: 'leave requests',
  student_letters: 'letters',
  student_notes: 'notes',
  student_siblings: 'sibling links',
  students: 'a further promotion',
};

export function holders(tables: string[]): string {
  const names = [...new Set(tables.map((table) => HOLDER_LABELS[table] ?? table.replace(/_/g, ' ')))];
  if (names.length <= 1) return names[0] ?? 'records';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** One sentence covering what moved, what did not, and why not. */
export function describeRevert(result: RevertPromotionsResult): string {
  const parts = [`${result.reverted} ${result.reverted === 1 ? 'promotion' : 'promotions'} undone`];

  if (result.blocked > 0) {
    parts.push(
      `${result.blocked} kept — they already have ${holders(result.blocked_by)} in this year`,
    );
  }
  if (result.not_promoted > 0) {
    parts.push(`${result.not_promoted} were not promoted into this year`);
  }

  return `${parts.join('. ')}.`;
}
