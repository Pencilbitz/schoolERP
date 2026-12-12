import 'server-only';

import { pickMostSpecific } from '@/features/templates/mapping-overlap';
import { PAGE_SIZE_CSS, renderTemplate, pageSheet } from '@/features/templates/merge';
import { loadStudentFeeCard } from '@/features/fees/student-fee-data';
import {
  balanceTokens,
  concessionTotals,
  fineTokens,
  openBalance,
} from '@/features/fees/fee-document-tokens';
import { amountInWords, formatCurrency, formatDate } from '@/lib/format';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { documentValues } from '@/features/fees/fee-policy';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { schoolToday } from '@/lib/school-time';
import { CERTIFICATES, type CertificateKind } from '@/features/fees/certificate-kinds';
import type { PageSize } from '@/types/database';

/**
 * The two certificates a school prints from fee data.
 *
 * ── Why they are one module ─────────────────────────────────────────────────
 * A paid fee certificate and a fee due certificate are the same document with
 * the opposite arithmetic: a heading block about the student, a table of lines,
 * a total, the total in words, and a signature. Writing them apart would mean
 * two copies of the header, two ways for the school name to be wrong, and two
 * places to fix the day somebody notices the session is missing.
 *
 * What genuinely differs is what a row IS — a receipt, or an unpaid instalment
 * — and that is the only thing `CERTIFICATES` below has to say.
 *
 * ── Why there is no built-in fallback ───────────────────────────────────────
 * Unlike a receipt, which must print the moment money changes hands whether or
 * not anybody has designed anything, a certificate is asked for in advance and
 * signed by the school. Printing a stock layout nobody chose, over a school's
 * name, is worse than telling them plainly that no certificate has been
 * designed yet — so that is what the action does.
 */

export interface PrintableCertificate {
  html: string;
  title: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface CertificateData {
  values: Record<string, string>;
  lines: Record<string, string>[];
  studentName: string;
  total: number;
  /**
   * The fee heads this certificate is actually about — the heads still owing on
   * a due certificate, the heads paid against on a paid one.
   *
   * Collected so the design can be resolved by head as well as by class, the
   * same way a receipt is (0132). One entry means the certificate has a single
   * subject and a head-mapped design can serve it; several mean it has none,
   * and it falls to the class or school-wide design.
   */
  feeTypeIds: string[];
}

/**
 * Everything a certificate of either kind needs, for one student.
 *
 * Both totals come from the same fee card the screen shows, so a certificate
 * and the balance a parent was quoted at the counter cannot disagree — which
 * they would the moment this recomputed either of them from the raw tables.
 */
export async function loadCertificateData(
  studentId: string,
  kind: CertificateKind,
  /**
   * Read past RLS, for a caller that has already proved whose child this is.
   *
   * The family-facing download needs it and the staff path must not have it.
   * A guardian holds no grant on `fee_types`, `fee_installments`, `fee_settings`
   * or `schools`, so on their own session every one of those reads comes back
   * EMPTY rather than refused — and the certificate would render with the right
   * child's name over no lines, no total and no school. A document that
   * disagrees with the school's copy is worse than no document.
   *
   * Passing this asserts the obligation the elevation carries: that the caller
   * has already checked the student belongs to them. `loadMyChildsFeeCard` and
   * `renderMyChildsReceipt` carry the same contract and discharge it the same
   * way — the ownership test runs first, on the caller's own session, and
   * nothing downstream re-checks it.
   */
  opts?: { elevated?: boolean },
): Promise<CertificateData | null> {
  const supabase = opts?.elevated ? createAdminClient() : await createClient();
  const card = await loadStudentFeeCard(studentId, { elevated: opts?.elevated });
  if (!card) return null;

  /**
   * The student FIRST, then their school by id.
   *
   * These two used to run together in a `Promise.all`, and the school read was
   * `.select('name, address, phone, email').limit(1)` — no filter at all. It
   * survived because `schools_read` (0001) scopes a SELECT to
   * `id = current_school_id()`, so an ordinary caller could only ever see their
   * own row and `limit(1)` happened to name it.
   *
   * That is a guard, not a decision, and it fails in both directions the
   * moment anything changes around it: a `super_admin` passes the same policy
   * for EVERY school, so a platform operator printing a certificate gets an
   * arbitrary tenant's letterhead over a real child's fees — and any caller
   * holding an elevated client bypasses RLS entirely, which is exactly what the
   * family-facing download added below has to do, because a guardian holds no
   * grant on `schools`.
   *
   * So the filter is written down rather than inherited. One serialised round
   * trip on a path that already awaits the whole fee card is not a cost worth
   * trading a cross-tenant letterhead for.
   */
  const { data: student } = await supabase
    .from('students')
    .select(
      'section, father_name, mother_name, guardian_name, phone, guardian_phone, email, school_id, details',
    )
    .eq('id', studentId)
    .maybeSingle();

  const { data: school } = student
    ? await supabase
        .from('schools')
        .select('name, address, phone, email')
        .eq('id', student.school_id)
        .maybeSingle()
    : { data: null };

  const today = formatDate(schoolToday());

  let lines: Record<string, string>[];
  let total: number;
  let feeTypeIds: string[];

  if (kind === 'fee_paid_certificate') {
    /**
     * One row per receipt, not per allocation.
     *
     * A parent filing this with a tax return is matching it against their bank
     * statement, where one payment is one line. Splitting a single ₹15,000
     * transfer into four allocation rows would be accurate and useless.
     *
     * Cancelled receipts are excluded: a certificate saying money was paid,
     * when the school has since reversed it, is a document the school would
     * rather not have signed.
     */
    const { data: receipts } = await supabase
      .from('fee_receipts')
      .select('receipt_no, paid_on, amount, payment_mode, reference_no, fee_for')
      .eq('student_id', studentId)
      .is('deleted_at', null)
      .order('paid_on');

    lines = (receipts ?? []).map((receipt, index) => ({
      line_no: String(index + 1),
      line_particular: receipt.fee_for,
      line_receipt_no: receipt.receipt_no ?? '—',
      line_date: formatDate(receipt.paid_on),
      line_mode: receipt.payment_mode.charAt(0).toUpperCase() + receipt.payment_mode.slice(1),
      line_reference: receipt.reference_no ?? '',
      line_amount: formatCurrency(Number(receipt.amount)),
    }));

    total = (receipts ?? []).reduce((sum, receipt) => sum + Number(receipt.amount), 0);

    /*
      Which heads the money went to.

      Asked of the allocations rather than read off `fee_for`, which is a
      printed phrase and not a key — "Tuition Fee — April" is a sentence a
      school can rename, and matching a design to it would be matching on
      display text. The allocation rows are what the receipt actually settled.

      A separate query, and only for the paid certificate: the rows above are
      one line per RECEIPT (a parent matches them against a bank statement),
      while this is one id per HEAD, and collapsing the two would put the wrong
      thing in front of the parent.
    */
    const { data: allocations } = await supabase
      .from('fee_receipt_allocations')
      .select('fee_type_id, fee_receipts!inner(student_id, deleted_at)')
      .eq('fee_receipts.student_id', studentId)
      .is('fee_receipts.deleted_at', null);

    feeTypeIds = [
      ...new Set(
        (allocations ?? [])
          .map((row) => (row as { fee_type_id: string | null }).fee_type_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
  } else {
    /**
     * One row per instalment that still owes something, named by its head.
     *
     * Heads with nothing outstanding are left out entirely rather than printed
     * as zero: a due certificate listing settled lines invites the reading that
     * they are also owed, and the person reading it is usually about to ask a
     * family for money.
     */
    const open = card.heads.flatMap((head) =>
      head.instalments
        .filter((instalment) => instalment.due > 0)
        .map((instalment) => ({ head, instalment })),
    );

    lines = open.map((row, index) => ({
      line_no: String(index + 1),
      line_particular: row.head.name,
      line_installment: row.instalment.name,
      line_due_date: row.instalment.dueOn ? formatDate(row.instalment.dueOn) : '',
      /*
       * What the line was priced at, and what the concession took off (0535).
       *
       * The WHOLE instalment, not a share of what is still open — unlike the
       * challan, which demands a part. `line_charged` below is `net`, which is
       * exactly `gross - discount`, so a design placing the three across a row
       * shows a sum that adds up.
       *
       * The concession is blank at zero and the gross is not, for the reason
       * the challan gives: a column of blanks reads as broken, a single figure
       * against the rows it applies to reads as a concession.
       */
      line_gross: formatCurrency(row.instalment.gross),
      line_concession:
        row.instalment.discount > 0 ? formatCurrency(row.instalment.discount) : '',
      line_charged: formatCurrency(row.instalment.net),
      line_paid: formatCurrency(row.instalment.paid),
      line_amount: formatCurrency(row.instalment.due),
      /*
       * What this line's lateness costs today (0536).
       *
       * Beside the amount rather than inside it, which is the rule the whole
       * module holds to: a fine is a charge the school may waive at the counter
       * and is not part of what was demanded. A design that added the column
       * into its own total would be quoting a family a figure the counter will
       * not necessarily ask for.
       *
       * Blank on a line that is merely unpaid — only a line PAST its due date
       * accrues anything, and a zero down every row of a reminder sent before
       * the date is a threat the school did not make.
       */
      line_fine: row.instalment.lateFee > 0 ? formatCurrency(row.instalment.lateFee) : '',
    }));

    total = open.reduce((sum, row) => sum + row.instalment.due, 0);

    /*
      The heads that still owe something — exactly the heads printed above.

      A synthetic `transport-<stop>` id is filtered out: `loadStudentFeeCard`
      invents one for a bus stop configured without a fee head behind it, and it
      is not a `fee_types` row, so a design could never be mapped to it. Passing
      it on would be passing a key that matches nothing.
    */
    feeTypeIds = [
      ...new Set(
        open
          .map((row) => row.head.id)
          .filter((id) => !id.startsWith('transport-')),
      ),
    ];
  }

  const value = (input: string | null | undefined) => input ?? '';

  // The signatory and the address come from Fee Settings → General, so a
  // certificate signed by the Principal says so without anybody editing HTML.
  const { general } = await loadFeePolicy(student?.school_id ?? '');

  return {
    studentName: card.student.name,
    total,
    lines,
    feeTypeIds,
    values: {
      ...documentValues(general, student?.details),
      school_name: value(school?.name) || 'School',
      school_address: value(school?.address),
      school_phone: value(school?.phone),
      school_email: value(school?.email),

      student_name: card.student.name,
      admission_no: value(card.student.admissionNo),
      class: value(card.student.className),
      section: value(student?.section),
      father_name: value(student?.father_name),
      mother_name: value(student?.mother_name),
      parent_name: value(student?.guardian_name ?? student?.father_name),
      phone: value(student?.phone ?? student?.guardian_phone),
      email: value(student?.email),
      academic_year: value(card.sessionName),
      fee_category: value(card.categoryName),

      date: today,
      // The number the certificate is ABOUT. Named `total_amount` for both
      // kinds so one starter design can serve either, with the heading saying
      // which it is.
      total_amount: formatCurrency(total),
      total_words: amountInWords(total),
      // What was charged, tax included — a certificate a parent files with a
      // tax return has to state the amount they were actually asked for.
      total_charged: formatCurrency(card.totals.payable),
      total_paid: formatCurrency(card.received),
      /*
       * What is still owed — now with the write-offs taken off (0536).
       *
       * ── The fault this closes ─────────────────────────────────────────────
       * This was `payable - received`, and it counted money the school had
       * AGREED NOT TO COLLECT as still owing. A family with a ₹1,500 waiver
       * approved against an ₹18,750 bill and ₹6,500 paid was handed a
       * certificate demanding ₹12,250 while holding a letter forgiving ₹1,500
       * of it — and the office screen, which has subtracted the waiver since
       * 2026-09-19, said ₹10,750. The school chases a figure its own fee card
       * disagrees with, and the parent has the letter.
       *
       * Identical to `{{total_balance}}` by construction, and deliberately so:
       * the old spelling is on every certificate design already in use, and it
       * should print the right number rather than be quietly retired. One
       * definition, in `openBalance`, so the two can never drift apart again.
       *
       * ── What it is NOT ────────────────────────────────────────────────────
       * Not the sum of the open instalments — that is `{{total_amount}}` on a
       * due certificate, and it is a different question (see `openBalance`). A
       * family who paid a round sum that named no instalment reads ₹0 here and
       * a table of open lines below, and both are true.
       */
      total_due: formatCurrency(openBalance(card)),
      /*
       * What the family was allowed, on both certificates (0535).
       *
       * On the DUE certificate it explains the figure being demanded. On the
       * PAID one it is the fact a parent claiming a fee deduction is most often
       * asked for: the school charged ₹74,000, allowed ₹12,000 and received the
       * rest, and a certificate stating only the receipts cannot be reconciled
       * against the school's own price list.
       *
       * The year's scope, not the certificate's line list — see
       * `concessionTotals`, and `total_charged` directly above, which is the
       * year too.
       */
      ...concessionTotals(card),
      /*
       * The penalty and the balance (0536).
       *
       * `balanceTokens` restates `total_charged` and `total_paid` — which this
       * map already set two lines above with the same figures — so that ONE
       * function owns what those words mean across every fee document. The
       * duplicate is deliberate and harmless; two definitions of "received"
       * would not be.
       *
       * `total_balance` and `total_due` are one figure under two names —
       * `openBalance`, the arithmetic the student's own fee card shows. The old
       * spelling is kept working because it is on designs already in use.
       */
      ...balanceTokens(card),
      ...fineTokens(card),
      line_count: String(lines.length),
    },
  };
}

/**
 * One certificate's markup, without the page around it.
 *
 * Split out from `certificateHtml` when the certificates roll learned to issue
 * a class at a time: a stack of forty is forty of these inside ONE document,
 * and the alternative — forty complete documents concatenated — is forty
 * `<html>` elements a browser renders as one and prints as anybody's guess.
 *
 * Sanitised on the way out, not only on the way in: the row could have been
 * written by something that is not the designer, and markup cleaned at one end
 * only is markup that eventually executes.
 */
export function certificateBody(
  data: CertificateData,
  template: { html: string },
  certificateNo: string,
): string {
  return renderTemplate(
    sanitizeTemplateHtml(template.html),
    { ...data.values, certificate_no: certificateNo },
    data.lines,
  );
}

/**
 * The school's design, rendered for one student, under the number it goes out
 * with.
 *
 * `certificateNo` is merged here rather than in `loadCertificateData` because
 * the two answer different questions: the data is what the school's records
 * say, and can be read as often as anybody likes; the number is taken once, at
 * the moment of issue, and a reprint hands back the one already recorded. See
 * `issueFeeCertificate` and `reprintFeeCertificate`.
 */
export function certificateHtml(
  data: CertificateData,
  template: { name: string; page_size: PageSize; html: string },
  kind: CertificateKind,
  certificateNo: string,
  /**
   * Whether the document prints itself on load. See `documentSheet`.
   *
   * True when it is issued, because that path writes it into a new window and a
   * script is the only way to reach the print sheet from there. False on a
   * reprint from the register, which prints from a hidden frame on the page —
   * and hands the SAME string to Download, where a file that opens the print
   * sheet every time it is double-clicked is not a file a school can keep.
   */
  { autoPrint = true }: { autoPrint?: boolean } = {},
): PrintableCertificate {
  const title = `${CERTIFICATES[kind].title} — ${data.studentName}`;
  const sheet = pageSheet(template.page_size);

  const body = certificateBody(data, template, certificateNo);

  const css = `
    @page { size: ${sheet.width} ${sheet.minHeight}; margin: 12mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }
  `;

  return {
    title,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(title)}</title>`,
      `<style>${css}</style>`,
      '</head><body>',
      body,
      autoPrint ? '<script>window.addEventListener("load",function(){window.print();});</script>' : '',
      '</body></html>',
    ].join('\n'),
  };
}

/**
 * A class's worth of certificates as ONE printable document.
 *
 * ── Why a stack and not a loop of windows ──────────────────────────────────
 * Forty certificates issued one press at a time is forty pop-ups, and a browser
 * blocks them from about the third onward — so the clerk gets four documents,
 * thirty-six burnt numbers and no way to tell which is which. One document with
 * a page break between each prints in a single press and comes off the printer
 * as a stack that can be handed out.
 *
 * ── Why the page size is the last one in ───────────────────────────────────
 * Same rule as `renderChallanStack`, for the same reason: one document has one
 * `@page` size, and a batch spanning two designs on different sheets has to
 * settle on one of them. Certificates rarely differ this way — a school designs
 * one and maps it school-wide — and where they do, the honest answer is that
 * the stack takes a size rather than silently cropping half of it.
 *
 * ── Why `autoPrint` defaults off ──────────────────────────────────────────
 * The same string is handed to Download, and a file that opens the print sheet
 * every time it is double-clicked is not a file a school can keep. The caller
 * that wants paper says so. See `certificateHtml`.
 */
export function certificateStack(
  entries: { body: string; pageSize: PageSize }[],
  { title, autoPrint = false }: { title: string; autoPrint?: boolean },
): PrintableCertificate & { count: number } {
  const sheet = PAGE_SIZE_CSS[entries[entries.length - 1]?.pageSize ?? 'A4'] ?? PAGE_SIZE_CSS.A4;

  const css = `
    @page { size: ${sheet.width} ${sheet.minHeight}; margin: 12mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 12px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }
    .certificate { break-after: page; page-break-after: always; }
    .certificate:last-child { break-after: auto; page-break-after: auto; }
  `;

  return {
    title,
    count: entries.length,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(title)}</title>`,
      `<style>${css}</style>`,
      '</head><body>',
      // The break lives on a wrapper rather than on a bare divider element
      // between certificates: an empty element between two pages prints as a
      // blank sheet in Chrome, and forty of them is a second ream.
      ...entries.map((entry) => `<div class="certificate">${entry.body}</div>`),
      autoPrint ? '<script>window.addEventListener("load",function(){window.print();});</script>' : '',
      '</body></html>',
    ].join('\n'),
  };
}

/**
 * The certificate template for this student's class and fees, or null.
 *
 * ── The two axes, and why a certificate has both ───────────────────────────
 * It used to be class alone. A school that prints its Transport fees on their
 * own stationery could say so on the receipt (0132) and not on the certificate
 * covering the same money, so the certificate gallery offered one question
 * where the receipt gallery offered two. Both galleries now write
 * `document_template_heads`, and both are read the same way here.
 *
 * ── The order, which is the whole rule ─────────────────────────────────────
 * Most specific first, exactly as `receipt_template_for` ranks it:
 *
 *   1. names this class AND this head   — the design for Grade 5 Transport
 *   2. names this head, any class       — the school's Transport certificate
 *   3. names this class, any head       — the Grade 5 certificate
 *   4. names neither                    — the school-wide certificate
 *
 * An unmapped list means "any", never "none" — which is what makes 3 and 4 the
 * fallbacks rather than rivals, and what `claimsTie` refuses to let two designs
 * do at the same level.
 *
 * ── Why more than one head means no head ───────────────────────────────────
 * A paid certificate usually covers a session's worth of receipts across every
 * head a family was billed for, and a due certificate covers everything still
 * owed. Such a certificate has no single subject, so there is no honest way to
 * pick between two head-mapped designs — it falls to the class or school-wide
 * design instead. Same sentence the receipt mapping dialog has always printed,
 * and the dialog says it for certificates too.
 *
 * Numbering is not resolved here. A receipt's design owns its series; a
 * certificate is numbered from the school's own run, taken by
 * `issue_fee_certificate_no` at the moment of issue. See 0093.
 */
export async function loadCertificateTemplate(
  kind: CertificateKind,
  classId: string | null,
  /** The heads this certificate is about. Several, or none, means "no head". */
  feeTypeIds: string[] = [],
  /**
   * Whose designs to read. REQUIRED in practice and typed optional only so the
   * staff call site reads unchanged where it already passes one.
   *
   * Same reasoning as the school read in `loadCertificateData`: this selected
   * `document_templates` filtered by `kind` and `is_active` and nothing else,
   * relying on RLS to keep it inside the tenant. That holds for an ordinary
   * staff caller and does not hold for a `super_admin`, nor for the elevated
   * client the family-facing download needs — and a certificate rendered
   * through ANOTHER school's design is a document with the wrong school's name
   * and signatory on it.
   */
  schoolId?: string,
): Promise<{ id: string; name: string; page_size: PageSize; html: string } | null> {
  const supabase = await createClient();

  let query = supabase
    .from('document_templates')
    .select('id, name, page_size, html')
    .eq('kind', kind)
    .eq('is_active', true);
  if (schoolId) query = query.eq('school_id', schoolId);

  const { data: templates } = await query.order('name');

  const usable = (templates ?? []).filter((row) => row.html.trim().length > 0);
  if (usable.length === 0) return null;

  const ids = usable.map((row) => row.id);

  const [{ data: mappings }, { data: headMaps }] = await Promise.all([
    supabase.from('document_template_classes').select('template_id, class_id').in('template_id', ids),
    supabase.from('document_template_heads').select('template_id, fee_type_id').in('template_id', ids),
  ]);

  const mapped = new Map<string, string[]>();
  for (const row of mappings ?? []) {
    mapped.set(row.template_id, [...(mapped.get(row.template_id) ?? []), row.class_id]);
  }

  const heads = new Map<string, string[]>();
  for (const row of headMaps ?? []) {
    heads.set(row.template_id, [...(heads.get(row.template_id) ?? []), row.fee_type_id]);
  }

  // The single head this certificate is about, or null where it is about
  // several — see the note above.
  const headId = feeTypeIds.length === 1 ? feeTypeIds[0] : null;

  // The precedence itself is in `mapping-overlap`, beside the rule that refuses
  // two designs of equal specificity. The two are the same rule read from
  // opposite ends and must not drift; `usable` is already ordered by name, so
  // a tie inside a step breaks the way the gallery's warning says it will.
  return pickMostSpecific(
    usable,
    (id) => mapped.get(id) ?? [],
    (id) => heads.get(id) ?? [],
    classId,
    headId,
  );
}
