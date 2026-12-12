import QRCode from 'qrcode';

import type { BillingSeller, InvoiceDetail } from '@/features/platform/billing/types';

/**
 * The QR code on a platform invoice.
 *
 * ── What this is, and what it is NOT ──────────────────────────────────────
 * It is NOT an e-invoice QR under rule 46(r). That one carries a signed JWT
 * issued by the Invoice Registration Portal and contains the IRN; it can only
 * be produced by registering the invoice with the IRP, which this platform does
 * not do. Printing a lookalike would be worse than printing nothing, because an
 * accounts department scanning it would expect an IRN and conclude the invoice
 * was registered when it was not. Said plainly here so nobody later assumes
 * otherwise from the fact there is a QR on the page.
 *
 * What it IS, in order of preference:
 *
 *   1. A UPI payment request, when a VPA is configured. Scanning it in any UPI
 *      app opens a transfer pre-filled with the payee, the exact balance due
 *      and the invoice number as the reference — which is the single most
 *      useful thing a QR on an invoice can do, and the reason a school's
 *      remittance can then be matched to the invoice without a phone call.
 *
 *   2. A plain-text reference block otherwise, so the QR still answers "which
 *      invoice is this piece of paper" when scanned by anything at all.
 *
 * The amount is the BALANCE, not the total: a partly-paid invoice scanned for
 * its total would be overpaid, and getting money back out of a school is an
 * afternoon nobody wants.
 */

/** Which of the two things the QR turned out to be. Printed as its caption. */
export type InvoiceQrKind = 'upi' | 'reference';

export interface InvoiceQr {
  kind: InvoiceQrKind;
  /** The encoded string, exposed for tests and for the caption's fallback. */
  payload: string;
  /** A PNG data URI, ready for `<img src>`. */
  dataUrl: string;
}

/**
 * UPI amounts are written with two decimals and a plain dot, never grouped.
 * `toLocaleString` would produce "10,903.33", which every UPI app rejects.
 */
function upiAmount(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

export function invoiceQrPayload(
  invoice: InvoiceDetail,
  seller: BillingSeller,
): { kind: InvoiceQrKind; payload: string } {
  const currency = invoice.currency ?? seller.currency ?? 'INR';
  const reference = invoice.number ?? invoice.id;

  /*
    UPI only for an issued invoice with something left to pay, and only in
    rupees. A pre-issue document has no number to quote and is not a debt yet;
    a settled one would invite a second payment; and the UPI rails are INR-only,
    so a dollar invoice must not be dressed up as scannable.
  */
  const payable =
    Boolean(seller.upiVpa) &&
    currency === 'INR' &&
    invoice.balance > 0 &&
    Boolean(invoice.number);

  if (payable && seller.upiVpa) {
    const params = new URLSearchParams({
      pa: seller.upiVpa,
      pn: seller.upiPayeeName ?? seller.legalName,
      am: upiAmount(invoice.balance),
      cu: 'INR',
      tn: `Invoice ${reference}`,
      tr: reference,
    });
    /*
      Built by hand rather than with `new URL()`. `upi:` is not a hierarchical
      scheme, so `new URL('upi://pay')` normalises `pay` into a HOST and then
      lowercases it — harmless here but a trap the moment the action is not
      already lowercase. `URLSearchParams` is still used for the escaping, which
      is the part worth not hand-rolling.
    */
    return { kind: 'upi', payload: `upi://pay?${params.toString()}` };
  }

  const lines = [
    seller.legalName,
    seller.gstin ? `GSTIN ${seller.gstin}` : null,
    `Invoice ${reference}`,
    invoice.issuedAt ? `Issued ${invoice.issuedAt.slice(0, 10)}` : null,
    `${currency} ${upiAmount(invoice.total)}`,
    invoice.balance > 0 ? `Balance ${currency} ${upiAmount(invoice.balance)}` : 'Paid in full',
  ].filter(Boolean);

  return { kind: 'reference', payload: lines.join('\n') };
}

/**
 * Renders the QR to a data URI.
 *
 * `margin: 1` rather than the library's default 4: the document already places
 * the code in a padded box, and four modules of white on every side shrinks the
 * payload area enough to matter at 22mm on paper.
 *
 * Error correction M, not the default M→ L trade some generators make. A QR on
 * a printed, folded, photocopied invoice needs the redundancy more than it
 * needs the smaller modules.
 */
export async function invoiceQr(
  invoice: InvoiceDetail,
  seller: BillingSeller,
): Promise<InvoiceQr> {
  const { kind, payload } = invoiceQrPayload(invoice, seller);
  const dataUrl = await QRCode.toDataURL(payload, {
    errorCorrectionLevel: 'M',
    margin: 1,
    scale: 6,
    color: { dark: '#1f2430ff', light: '#ffffffff' },
  });
  return { kind, payload, dataUrl };
}
