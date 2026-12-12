import type { Metadata } from 'next';

import { BadgeCheck } from '@/components/icons';
import { CERTIFICATES } from '@/features/fees/certificate-kinds';
import { ParentCertificateActions } from '@/features/fees/parent-certificate-actions-button';
import { loadMyChildsFeeCertificates } from '@/features/fees/parent-certificate-data';
import { PanelEmpty, PanelList, PanelRow, PortalPanel } from '@/features/parents/portal-panel';
import { PreviewNotice } from '@/features/parents/portal-states';
import { PageHeader } from '@/components/shared/page-header';
import { requireParentPage, sessionCan } from '@/lib/auth/parent-session';
import { formatDate } from '@/lib/format';

export const metadata: Metadata = { title: 'Fee certificates' };

/**
 * The fee certificates the school has signed for this child.
 *
 * ── A list, not a generator ────────────────────────────────────────────────
 * There is no "create" button here and there must not be. Issuing a fee
 * certificate calls `issue_fee_certificate_no`, which takes the next number
 * off the school's series and writes a row into `issued_documents` in one
 * transaction — so a family tapping a button would be moving a school's
 * counter and signing a document in its name. A certificate is something a
 * school issues on request; the portal's job is to hand over a copy of one
 * that already exists.
 *
 * It would not have worked either. That RPC is granted to `authenticated`, so
 * a parent CAN call it, but its body raises unless `can_access('fees')`, which
 * no guardian holds. The failure shape is the worst available: an
 * administrator previewing the portal passes the check, so the feature tests
 * green for whoever builds it and is dead for every family that uses it.
 *
 * ── Why the page exists at all when it is often empty ──────────────────────
 * Because a family cannot otherwise find out that a certificate they were
 * given months ago is still available, and because the empty state is where
 * they learn the two kinds exist and what each is for. "Ask the office for a
 * paid fee certificate" is a more useful screen than no screen.
 *
 * ── `view` lists, `print` downloads ────────────────────────────────────────
 * `parent_fees` carries `['view', 'print']`. A school that lets a family read
 * their fees without taking paper away has made a real choice, so the rows are
 * always listed — knowing a certificate exists is a view — and only the
 * Download control is withheld.
 *
 * ── Not gated on `isReadOnlyYear`, deliberately ────────────────────────────
 * Every other fee page hides its controls in a past year because they act.
 * Nothing here acts: no order is raised, no number is taken, no row is
 * written. Re-reading a document the school already signed is exactly the kind
 * of thing a family should still be able to do in a year they have left.
 */
export default async function ParentFeeCertificatesPage() {
  const session = await requireParentPage('parent_fees');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader
          title="Fee certificates"
          description="Letters the school has signed about your fees."
        />
        <PreviewNotice what="fee certificates" />
      </>
    );
  }

  const certificates = await loadMyChildsFeeCertificates(child.id);
  const canDownload = sessionCan(session, 'parent_fees', 'print');

  return (
    <>
      <PageHeader
        title="Fee certificates"
        description="Letters the school has signed about your fees."
      />

      <PortalPanel
        tone="violet"
        icon={BadgeCheck}
        title="Certificates the school has issued"
        hint="Each copy shows the letter the school signed and its original number."
        footer={
          /* A certificate belongs to the enrolment it was issued against, and
             a promotion makes a new one — so last year's letter is under last
             year. Said only to a family that HAS another year, because to
             everybody else it is a sentence about a control they do not have. */
          session.years.length > 1
            ? 'To find an older certificate, choose its year at the top of the page.'
            : undefined
        }
      >
        {certificates.length === 0 ? (
          <PanelEmpty>
            The school has not issued a fee certificate for {child.first_name} yet. Ask the school office for a letter that shows the fees you paid or the fees you still need to pay. You can use the paid fee letter for a tax return or a scholarship.
          </PanelEmpty>
        ) : (
          <PanelList>
            {certificates.map((row) => (
              <PanelRow
                key={row.id}
                label={CERTIFICATES[row.kind].title}
                hint={[
                  row.document_no ? `No. ${row.document_no}` : null,
                  `Issued ${formatDate(row.issued_at)}`,
                  [row.class_name, row.section].filter(Boolean).join(' · ') || null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                badge={
                  canDownload ? (
                    <ParentCertificateActions
                      documentId={row.id}
                      label={row.document_no ?? CERTIFICATES[row.kind].title}
                    />
                  ) : undefined
                }
              />
            ))}
          </PanelList>
        )}
      </PortalPanel>
    </>
  );
}
