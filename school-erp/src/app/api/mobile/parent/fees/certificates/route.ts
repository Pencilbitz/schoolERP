import { NextResponse } from 'next/server';

import { CERTIFICATES } from '@/features/fees/certificate-kinds';
import { downloadMyChildsFeeCertificate } from '@/features/fees/parent-certificate-actions';
import { loadMyChildsFeeCertificates } from '@/features/fees/parent-certificate-data';
import { requireParentPage, sessionCan } from '@/lib/auth/parent-session';

import { asMobileCaller, jsonBody, uuidOf } from '../../../caller';

/**
 * Fee certificates for the parent app — the web's `/parent/fees/certificates`.
 *
 *   list      { studentId }  → the certificates the school has issued
 *   document  { documentId } → the certificate's HTML in the school's design,
 *                              which the app lays out as a PDF
 *
 * Both are the portal's own loaders, so the same checks apply: the child must
 * be on this login for the year selected (the app sends the `parent_year`
 * cookie), and a copy needs the `parent_fees` print grant. A certificate is
 * filed under the year it was issued in, as it is in the browser.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  if (!body) return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  const action = typeof body.action === 'string' ? body.action : '';

  return asMobileCaller(request, 'You are not allowed to open fee certificates.', async () => {
    switch (action) {
      case 'list': {
        const studentId = uuidOf(body, 'studentId');
        if (!studentId) return { ok: false, message: 'Name the child.' };
        const session = await requireParentPage('parent_fees');
        const rows = await loadMyChildsFeeCertificates(studentId);
        return {
          ok: true,
          canDownload: sessionCan(session, 'parent_fees', 'print'),
          hasOtherYears: session.years.length > 1,
          certificates: rows.map((row) => ({
            id: row.id,
            title: CERTIFICATES[row.kind].title,
            kind: row.kind,
            documentNo: row.document_no,
            className: [row.class_name, row.section].filter(Boolean).join(' · ') || null,
            issuedAt: row.issued_at,
          })),
        };
      }

      case 'document': {
        const documentId = uuidOf(body, 'documentId');
        if (!documentId) return { ok: false, message: 'Name the certificate.' };
        const result = await downloadMyChildsFeeCertificate(documentId);
        if (!result.ok) return { ok: false, message: result.error };
        return { ok: true, html: result.data.html, title: result.data.title };
      }

      default:
        return { ok: false, message: 'Unknown certificate action.' };
    }
  });
}
