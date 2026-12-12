import type { TemplateKind } from '@/types/database';

/**
 * Where each kind of design is listed and edited.
 *
 * ── Why this is a module of its own ─────────────────────────────────────────
 * There were three copies of this map: one in `actions.ts` so a save could
 * revalidate its own screen, one inside the gallery component so a card could
 * link to its designer, and — the moment the numbering screen began saying
 * which designs a series numbers — nearly a fourth. Three copies of eleven
 * routes is three chances for a new kind to be added to two of them, and the
 * symptom of the miss is a link that 404s or a screen that goes stale after a
 * save, neither of which points at the map.
 *
 * `actions.ts` is `'use server'`, so its copy could not simply be exported and
 * imported by a client component: every export of a server module must be an
 * async function. Hence a plain module both sides can read.
 */
export const TEMPLATE_GALLERY: Record<TemplateKind, string> = {
  admission: '/settings/admission-forms',
  admission_receipt: '/settings/admission-receipts',
  letter: '/settings/letter-templates',
  receipt: '/settings/fee-receipt-templates',
  fee_paid_certificate: '/settings/fee-paid-certificate',
  fee_due_certificate: '/settings/fee-due-certificate',
  fee_challan: '/settings/fee-challan',
  fee_cancellation_note: '/settings/fee-cancellation-note',
  fee_refund_voucher: '/settings/fee-refund-voucher',
  fee_wallet_receipt: '/settings/fee-wallet-receipt',
  transfer_certificate: '/settings/transfer-certificate',
  id_card: '/settings/id-card',
  report_card: '/settings/report-card',
  staff_letter: '/settings/staff-letters',
  staff_id_card: '/settings/staff-id-card',
};
