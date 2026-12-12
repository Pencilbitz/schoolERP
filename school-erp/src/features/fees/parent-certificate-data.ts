import 'server-only';

import { cache } from 'react';

import { CERTIFICATE_KINDS, type CertificateKind } from '@/features/fees/certificate-kinds';
import { requireParentPage } from '@/lib/auth/parent-session';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * The fee certificates the school has already issued for one child.
 *
 * ── Why a family sees a LIST and not a button ──────────────────────────────
 * There is no "generate" here, and that is the whole design of the page this
 * feeds. Issuing a fee certificate calls `issue_fee_certificate_no`, which is
 * `security definer` and does two things in one transaction: it takes the next
 * number off the school's series and it INSERTS a row into `issued_documents`.
 * A family tapping Download must never move a school's counter or write to its
 * register — a certificate is a document the school signs, not a report the
 * holder runs.
 *
 * It would also not have worked. That RPC is granted to `authenticated`, so a
 * parent can call it, but its body raises unless `public.can_access('fees')`,
 * which no guardian satisfies. The failure shape is the bad one: an
 * administrator previewing the portal passes (`can_access` short-circuits on
 * `is_school_admin()`), so the feature tests green for whoever builds it and is
 * dead for every family that uses it.
 *
 * So the portal reads what the office has already handed over, and offers a
 * copy of it. `certificate-print.ts` states the same rule for the staff side:
 * "a certificate is asked for in advance and signed by the school."
 *
 * ── Why this is not in the `'use server'` action file ──────────────────────
 * A loader does not need to be a public endpoint, and every export of a
 * `'use server'` module is one. Same split `parent-receipt-actions.ts` already
 * keeps.
 *
 * ── Why it reads elevated ──────────────────────────────────────────────────
 * `issued_documents` is a school's own register of what it has signed; no
 * guardian policy reaches it, and an unelevated read comes back empty rather
 * than refused — which would present as "your school has issued nothing" to
 * every family on earth. The obligation that comes with elevation is
 * discharged here, above the read: the student must be one of this session's
 * own children, and the row must belong to this session's school.
 */
export interface MyChildsCertificate {
  id: string;
  kind: CertificateKind;
  /** The number on the paper. Null for a design issued before numbering. */
  document_no: string | null;
  /** Where the child was when it was issued — not where they are now. */
  class_name: string | null;
  section: string | null;
  issued_at: string;
}

export const loadMyChildsFeeCertificates = cache(
  async (studentId: string): Promise<MyChildsCertificate[]> => {
    const session = await requireParentPage('parent_fees');

    /* The ownership check, on the caller's own session, before anything is
       read with elevation. A student id posted by hand for another family
       returns an empty list — the same answer as a child with no certificates,
       deliberately, so this cannot be used to ask whose child is whose. */
    if (!session.children.some((child) => child.id === studentId)) return [];

    const admin = createAdminClient();
    const { data } = await admin
      .from('issued_documents')
      .select('id, kind, document_no, class_name, section, issued_at, school_id')
      .eq('student_id', studentId)
      /* Fee certificates only. `issued_documents` is shared with transfer
         certificates, ID cards and everything else the school signs, and this
         page is reached from the fee menu. */
      .in('kind', [...CERTIFICATE_KINDS])
      .order('issued_at', { ascending: false });

    return (data ?? [])
      /* Belt and braces over the elevated client: the ownership check above
         already binds, and this makes a cross-tenant row impossible to render
         even if a student id were ever reused across schools. */
      .filter((row) => row.school_id === session.schoolId)
      .map((row) => ({
        id: row.id,
        kind: row.kind as CertificateKind,
        document_no: row.document_no,
        class_name: row.class_name,
        section: row.section,
        issued_at: row.issued_at,
      }));
  },
);
