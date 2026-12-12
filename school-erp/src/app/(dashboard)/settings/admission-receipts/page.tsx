import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import styles from '@/features/admission/setup/admission-setup.module.css';
import { getTemplates } from '@/features/templates/queries';
import { TemplatesManager } from '@/features/templates/templates-manager';
import { canEditNow, requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Admission fee receipts' };

/**
 * The receipt the admission counter hands an applicant.
 *
 * ── Why this is not Fees → Receipt templates ────────────────────────────────
 * That gallery designs a STUDENT's receipt, and every field on it assumes one:
 * an admission number, the class the child is in, a head from the annual fee
 * structure. Somebody paying a form fee has none of those. They have an enquiry
 * number, a class they have applied FOR, and a named application fee from 0233
 * — so the two designs share a designer and almost no tokens, which is exactly
 * the split `admission_receipt` (0235) draws.
 *
 * ── Why the numbering is not configured here ────────────────────────────────
 * It is configured on Document numbering, where every number this school issues
 * is configured, and 0233 already gave the application fee its own run —
 * `APF-{session}-0001`, restarting each year. This gallery shows which run
 * claims each design, what it will produce next and the one token to put on the
 * paper, and lets a design be moved onto a different named run. What it does
 * not do is offer a second place to invent numbering, because a school that can
 * set a prefix in two screens has two prefixes.
 */
export default async function AdmissionReceiptTemplatesPage() {
  const session = await requirePage('admission_fees');
  const { templates, classes, mappedClasses, heads, mappedHeads, headsAxis, numbering, library, schoolName } =
    await getTemplates('admission_receipt');

  return (
    <>
      <PageHeader
        title="Admission fee receipts"
        className={styles.heading}
        description="Design the receipts issued at the admission counter and assign each design to its classes and fees."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Admission setup', href: '/settings/admission-setup' },
          { label: 'Fee receipts' },
        ]}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/settings/application-fees">Application fees</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/settings/numbering">Numbering</Link>
            </Button>
          </>
        }
      />

      <TemplatesManager
        library={library}
        schoolName={schoolName}
        kind="admission_receipt"
        templates={templates}
        classes={classes}
        mappedClasses={mappedClasses}
        heads={heads}
        mappedHeads={mappedHeads}
        headsAxis={headsAxis}
        numbering={numbering}
        canEdit={await canEditNow(session, 'admission_fees')}
      />
    </>
  );
}
