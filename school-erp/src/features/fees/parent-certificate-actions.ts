'use server';

import { CERTIFICATE_KINDS, type CertificateKind } from '@/features/fees/certificate-kinds';
import { certificateHtml, loadCertificateData } from '@/features/fees/certificate-print';
import { fail, ok, type ActionResult } from '@/lib/actions/result';
import { requireParentPage } from '@/lib/auth/parent-session';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * A copy of a fee certificate the school has ALREADY issued, for the family it
 * was issued to.
 *
 * ── What this deliberately is not ──────────────────────────────────────────
 * It does not issue one. There is no parent-facing path to
 * `issue_fee_certificate_no`, and there must not be: that RPC takes the next
 * number off the school's series and inserts into `issued_documents` in one
 * transaction, so a family tapping Download would move a counter and write to
 * a register. A certificate is a document a school signs on request, not a
 * report its holder runs. `loadMyChildsFeeCertificates` lists what exists;
 * this re-renders one of those rows under the number it already carries.
 *
 * ── Why `'print'` and not the default `'view'` ─────────────────────────────
 * `parent_fees` carries the actions `['view', 'print']`, and this produces a
 * document. A school that has given a family read access to their fees without
 * the right to take paper away has made a real choice, and the portal honours
 * it — the page still LISTS the certificates, because knowing one exists is a
 * view; only the button is withheld.
 *
 * ── The authorisation, in order ────────────────────────────────────────────
 * Session, then ownership, then elevation — the same order
 * `renderMyChildsReceipt` keeps, and for the same reason: the obligation that
 * comes with an admin client is discharged ABOVE the elevated read, and
 * nothing downstream re-checks it.
 *
 * One refusal covers not-found, another school's, another family's and
 * not-a-fee-certificate. Distinguishing them would turn this into a way to ask
 * which document ids are real and whose they are.
 */
export async function downloadMyChildsFeeCertificate(
  documentId: string,
): Promise<ActionResult<{ html: string; title: string }>> {
  const session = await requireParentPage('parent_fees', 'print');

  /* The active year's enrolments. A certificate issued against a previous
     enrolment belongs to that year and is reached by switching to it — the
     same rule every other page in this portal follows, and the reason the
     certificates page carries a footer saying so. */
  const mine = new Set(session.children.map((child) => child.id));

  const admin = createAdminClient();
  const { data: issued } = await admin
    .from('issued_documents')
    .select('id, student_id, school_id, kind, template_id, template_name, document_no')
    .eq('id', documentId)
    .in('kind', [...CERTIFICATE_KINDS])
    .maybeSingle();

  if (
    !issued ||
    issued.school_id !== session.schoolId ||
    !issued.student_id ||
    !mine.has(issued.student_id)
  ) {
    return fail('That certificate is not available.');
  }

  const kind = issued.kind as CertificateKind;

  /*
   * The design it was ISSUED with, by id — never a fresh lookup by kind and
   * class. A reprint has to be the same piece of paper the school signed, and
   * a school that has since redesigned its certificate would otherwise hand
   * the family a document that does not match the one in their file.
   */
  const { data: template } = issued.template_id
    ? await admin
        .from('document_templates')
        .select('id, name, page_size, html')
        .eq('id', issued.template_id)
        .eq('school_id', session.schoolId)
        .maybeSingle()
    : { data: null };

  if (!template || template.html.trim().length === 0) {
    return fail(
      `The design “${issued.template_name ?? 'this certificate used'}” has been removed by the school, so a copy cannot be made. Please ask the school office.`,
    );
  }

  const data = await loadCertificateData(issued.student_id, kind, { elevated: true });
  if (!data) return fail('That certificate is not available.');

  /*
   * An empty certificate is refused, and this is the common case on a page
   * that lives for ever.
   *
   * The ISSUE path already refuses a certificate with no lines, but the staff
   * REPRINT path does not — and on a permanent family-facing button that gap
   * is the ordinary outcome rather than an edge case: a fee due certificate
   * re-rendered after the family has paid draws the table headers, no rows,
   * and "Total outstanding ₹0.00" underneath a sentence certifying that fees
   * REMAIN outstanding. The number and the date on the row are still true and
   * the family may hold the paper; only the copy is withheld, and the reason
   * is said in words rather than rendered as a blank form.
   */
  if (data.lines.length === 0) {
    return fail(
      kind === 'fee_due_certificate'
        ? 'This certificate was for fees that have since been settled, so a copy cannot be made. Please ask the school office if you need a statement.'
        : 'The payments this certificate covered are no longer on record. Please ask the school office.',
    );
  }

  return ok(
    certificateHtml(data, template, kind, issued.document_no ?? '', { autoPrint: false }),
  );
}
