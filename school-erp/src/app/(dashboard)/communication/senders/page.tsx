import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { isAdminRole } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { listSchoolSenders } from '@/features/communication/sender-actions';
import { SenderManager } from './sender-manager';

export const metadata: Metadata = { title: 'Sending addresses' };

/**
 * Which address this school's email goes out as.
 *
 * ── Why this screen is new and the capability is not ──────────────────────
 * `send.ts` has resolved the envelope From out of `mail_identities` for a long
 * time, and correctly: this school's verified identities plus the platform's,
 * never another school's. What did not exist was any way for a school to SEE
 * that or add to it — every policy on the table was `is_super_admin()` until
 * 0528, so the answer to "why does our mail come from the platform domain"
 * lived entirely inside /master.
 *
 * ── What a school can and cannot do here ──────────────────────────────────
 * Claim an address and ask Amazon to verify it. Nothing on this screen can
 * mark anything verified — that is `mail_identities_guard` (0528), and it is
 * the reason the page can exist at all: `verified` is the column the sender
 * trusts, so a screen that could write it would be a screen that could send as
 * anybody.
 *
 * Platform-wide identities are listed because this school really may send on
 * them, and shown as not-removable because they are not this school's to
 * remove.
 */
export default async function SendersPage() {
  const session = await requirePage('communication');
  const senders = await listSchoolSenders();

  return (
    <>
      <PageHeader
        title="Sending addresses"
        description="See which addresses can send school email. Amazon checks each address before the school can use it."
        breadcrumbs={[
          { label: 'Communication', href: '/communication' },
          { label: 'Sending addresses' },
        ]}
      />
      <SenderManager
        initial={senders.ok ? senders.data : []}
        loadError={senders.ok ? null : senders.error}
        canManage={isAdminRole(session.role)}
        schoolName={session.school.name}
      />
    </>
  );
}
