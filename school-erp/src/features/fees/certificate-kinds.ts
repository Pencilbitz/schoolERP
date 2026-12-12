import type { TemplateKind } from '@/types/database';

/**
 * What a fee certificate is, with no server dependencies.
 *
 * Kept apart from `certificate-print.ts` for the same reason
 * `collection-rules.ts` is kept apart from its reader: this is imported by the
 * gallery's create button and the fee card's print button, both `'use client'`.
 * A module that reaches the Supabase server client — or, through
 * `student-fee-data`, `next/server`'s `after` — cannot be imported from either,
 * and the failure is not a type error. It is the whole dashboard layout failing
 * to compile, because the poisoned import is traced through every route that
 * touches it.
 */
export const CERTIFICATE_KINDS = ['fee_paid_certificate', 'fee_due_certificate'] as const;
export type CertificateKind = (typeof CERTIFICATE_KINDS)[number];

export function isCertificateKind(kind: TemplateKind): kind is CertificateKind {
  return (CERTIFICATE_KINDS as readonly string[]).includes(kind);
}

export const CERTIFICATES: Record<
  CertificateKind,
  { title: string; noun: string; settingsPath: string }
> = {
  fee_paid_certificate: {
    title: 'Paid Fee Certificate',
    noun: 'paid fee certificate',
    settingsPath: '/settings/fee-paid-certificate',
  },
  fee_due_certificate: {
    title: 'Fee Due Certificate',
    noun: 'fee due certificate',
    settingsPath: '/settings/fee-due-certificate',
  },
};

/**
 * A challan is not a certificate.
 *
 * It is kept beside them because it shares the gallery, the designer and the
 * class mapping — but it is a demand rather than a statement of fact, it
 * carries a number, and issuing one WRITES a row. So it has its own constant
 * rather than being folded into `CERTIFICATES`, where the word "certificate"
 * would then be doing two jobs.
 */
export const CHALLAN = {
  kind: 'fee_challan' as const,
  title: 'Fee Challan',
  settingsPath: '/settings/fee-challan',
};
