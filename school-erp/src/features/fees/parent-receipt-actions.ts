'use server';

import { fail, ok, type ActionResult } from '@/lib/actions/result';
import {
  loadReceiptForPrint,
  loadReceiptTemplate,
  receiptHtml,
  templateReceiptHtml,
} from '@/features/fees/receipt-print';
import { requireParentPage } from '@/lib/auth/parent-session';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * The receipt a family can take away, from `/parent/fees`.
 *
 * ── Why the portal had no way to one ───────────────────────────────────────
 * `renderFeeReceipt` in `features/fees/actions.ts` is gated on
 * `requirePage('fees', 'print')` — a STAFF page key. A guardian holds
 * `parent_fees`, whose whole catalogue is `['view', 'print']`, and never holds
 * `fees` at all. So the one document a school hands a parent as proof of
 * payment was the one document the parent portal could not produce: the receipt
 * was listed, with its number and its amount, and there was no way to get a
 * copy of it without ringing the office.
 *
 * ── Why a separate module and not another export in `actions.ts` ───────────
 * The same reason `parent-pay-actions.ts` is separate: every export in a
 * `'use server'` file is a public endpoint, and `features/fees/actions.ts` is a
 * very large one. A portal page importing it to reach a single function widens
 * both the client bundle and the addressable surface. This file has one
 * endpoint and its body is the authorisation that endpoint needs.
 *
 * ── The authorisation ──────────────────────────────────────────────────────
 * Narrowest available, and taken from the session rather than from the request:
 * the receipt must belong to a student in `session.children`, which is built
 * from `guardian_students` and nothing a browser can influence. A receipt id
 * posted by hand for another family gets the same refusal as one that does not
 * exist — deliberately the same, so the endpoint cannot be used to discover
 * which ids are real.
 *
 * A **voided** receipt is refused too. `deleted_at` is how a school withdraws
 * one, and handing a family a printable copy of a receipt the school has torn
 * up would produce exactly the argument the register exists to prevent.
 *
 * ── Why it reads with the admin client ─────────────────────────────────────
 * The same elevation contract `payMyChildsFees` uses, and for the same reason.
 * `loadReceiptForPrint` reads `fee_receipt_allocations`, `fee_receipt_tenders`,
 * `fee_types`, `fee_installments` and `fee_settings` — a price list and a tax
 * policy, none of which a guardian's RLS reaches. Read on the family's own
 * session those come back empty and the receipt renders with no lines, no
 * modes and no tax: a document that disagrees with the paper copy the office
 * holds, which is worse than no document.
 *
 * The obligation is therefore this function's, and it is discharged ABOVE the
 * elevated read — the ownership check runs first, on the caller's own session,
 * and nothing downstream re-checks it.
 */
export async function renderMyChildsReceipt(
  receiptId: string,
): Promise<ActionResult<{ html: string; title: string }>> {
  // `print`, as the certificate download asks: a school that has switched
  // printing off for families has switched off saving the receipt too.
  const session = await requireParentPage('parent_fees', 'print');

  /*
   * Whose receipt this is, asked before anything is loaded with elevation.
   *
   * `session.children` is the ACTIVE YEAR's enrolments only — see
   * `ParentPortalSession.children`, which says so. This comment used to claim
   * the opposite ("spans every year this family has a child in"), and the
   * claim mattered: a promotion copies a child into a NEW `students` row, so a
   * receipt issued against last year's enrolment is NOT in this set and does
   * not print until the family switches year.
   *
   * The CHECK is right and stays. Year-scoping is how the whole portal works
   * and the switcher is the way to another year; widening this to every
   * enrolment would also be the moment a sibling's documents became reachable
   * from a page headed with one child's name. Only the reasoning was wrong,
   * and it was about to be copied into the certificate endpoint next door.
   */
  const mine = new Set(session.children.map((child) => child.id));

  const admin = createAdminClient();
  const { data: receipt } = await admin
    .from('fee_receipts')
    .select('id, student_id, school_id, deleted_at')
    .eq('id', receiptId)
    .maybeSingle();

  /*
   * One refusal for four different failures — not found, another school's,
   * another family's, and withdrawn. Distinguishing them here would turn this
   * into a way to ask "is this id real" and "does it belong to someone else",
   * which is a question a receipt endpoint should not answer.
   */
  if (
    !receipt ||
    receipt.school_id !== session.schoolId ||
    !receipt.student_id ||
    !mine.has(receipt.student_id) ||
    receipt.deleted_at
  ) {
    return fail('That receipt is not available.');
  }

  const data = await loadReceiptForPrint(receiptId, admin);
  if (!data) return fail('That receipt is not available.');

  /*
   * The school's own design where it has mapped one to this class, otherwise
   * the built-in layout — the same choice, in the same order, that the
   * counter's `renderFeeReceipt` makes. A family and a clerk printing the same
   * receipt must get the same piece of paper; if this branched differently the
   * copy in the parent's inbox and the copy in the school's file could be
   * compared and found to disagree.
   */
  const template = await loadReceiptTemplate(data, admin);

  return ok(template ? templateReceiptHtml(data, template) : receiptHtml(data));
}
