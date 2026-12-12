'use client';

import { DocumentRowActions } from '@/components/shared/document-row-actions';
import { downloadMyChildsFeeCertificate } from '@/features/fees/parent-certificate-actions';

/**
 * Download one fee certificate, on the family's own certificates page.
 *
 * The receipt button's twin, and deliberately identical in every way except
 * which action remakes the document — see `ParentReceiptActions` for the
 * reasoning behind `DocumentRowActions`, behind `appearance="labelled"` on a
 * screen read by a parent who may read little English, and behind the portal
 * offering Download without Print (there is no printer at the other end of a
 * phone, and Print was the button most likely to be pressed by mistake).
 *
 * What differs is the authorisation underneath: `downloadMyChildsFeeCertificate`
 * asks for `parent_fees` with `'print'` and re-renders a row the school has
 * already issued, under the number it already carries. It never issues one —
 * that would move the school's numbering series. The page lists certificates
 * whether or not this button is drawn, because knowing a certificate exists is
 * a view and only taking a copy of it is a print.
 */
export function ParentCertificateActions({
  documentId,
  label,
  appearance = 'labelled',
}: {
  documentId: string;
  /** The certificate number, for the screen-reader label and the file name. */
  label: string;
  appearance?: 'icons' | 'labelled';
}) {
  return (
    <DocumentRowActions
      load={() => downloadMyChildsFeeCertificate(documentId)}
      label={label}
      appearance={appearance}
      offer="download"
    />
  );
}
