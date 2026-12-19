/**
 * The invoice as a standalone, print-ready A4 document.
 *
 * Client-safe and self-contained — no server imports, no external assets — so
 * the same string can be posted to `/api/documents/pdf` for a download and
 * dropped into a print frame. The money is read off the (immutable) invoice; it
 * is never recomputed here, so the PDF and the screen can never disagree.
 *
 * ── Why A4 is declared rather than assumed ────────────────────────────────
 * The old version set `padding: 32px 36px` on `body` and nothing else, which
 * leaves the page size to whatever headless Chrome defaults to — US Letter.
 * On Letter an A4-designed invoice loses 18mm off the bottom and gains 6mm at
 * the side, so a one-page invoice with a full totals block reflows onto two,
 * and the second page carries the footer alone. `@page { size: A4 }` is the
 * whole fix, and it has to be in the document because the PDF route renders
 * exactly this HTML.
 *
 * ── Why the tax table is per rate, not per line ───────────────────────────
 * Since 0620 one invoice can carry several GST rates — software at 18% beside
 * resold messaging under a different SAC. A single "GST @ 18%" row is then a
 * lie, and a row per invoice LINE is unreadable on an invoice with twelve of
 * them. Grouping by rate is also what a GST return wants: taxable value and tax
 * per rate per HSN, which is exactly the HSN summary table below the totals.
 */

import {
  BILLING_CYCLE_LABELS,
  INVOICE_STATUS_LABELS,
  type BillingSeller,
  type InvoiceDetail,
} from '@/features/platform/billing/types';
import type { InvoiceQr } from '@/features/platform/billing/invoice-qr';

/** HTML-escape — every value below is untrusted (a school's own legal name). */
function esc(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function money(amount: number, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount ?? 0);
}

/**
 * A unit price, to four decimals, trailing zeros trimmed.
 *
 * `money()` would render a per-message rate of ₹0.1450 as ₹0.15 — which is not the
 * rate on the customer's order, and makes `quantity × rate` fail to equal the
 * line amount by up to 3%. An invoice whose own arithmetic does not check out
 * is the fastest way to lose an argument about it.
 */
function unitPrice(amount: number, currency = 'INR'): string {
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  const fixed = (amount ?? 0).toFixed(4).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return `${symbol}${fixed}`;
}

/** Quantities are counts, mostly whole — 1,132 messages, not 1,132.000. */
function qty(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Number.isInteger(rounded)
    ? new Intl.NumberFormat('en-IN').format(rounded)
    : new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(rounded);
}

function date(value: string | null): string {
  if (!value) return '—';
  const d = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/* -------------------------------------------------------------------------- */
/* Amount in words                                                             */
/* -------------------------------------------------------------------------- */

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
  'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  const t = TENS[Math.floor(n / 10)];
  const o = ONES[n % 10];
  return o ? `${t} ${o}` : t;
}

/**
 * The rupee figure in words, on the Indian scale.
 *
 * Not decoration: an invoice is routinely required to carry the amount in
 * words, and it is the only part of the document that cannot be altered by
 * changing one digit. Grouped 2-2-3 (crore, lakh, thousand, hundred) because
 * "One Lakh Nine Thousand" is what a cheque and a GST return both expect —
 * `toLocaleString('en-IN')` groups the DIGITS that way but has nothing to say
 * about words.
 */
export function amountInWords(amount: number, currency = 'INR'): string {
  const unit = currency === 'INR' ? 'Rupees' : currency;
  const sub = currency === 'INR' ? 'Paise' : 'Cents';

  const total = Math.round(Math.abs(amount ?? 0) * 100);
  const whole = Math.floor(total / 100);
  const fraction = total % 100;

  function words(n: number): string {
    if (n === 0) return 'Zero';
    const parts: string[] = [];
    const crore = Math.floor(n / 10_000_000);
    const lakh = Math.floor((n % 10_000_000) / 100_000);
    const thousand = Math.floor((n % 100_000) / 1_000);
    const hundred = Math.floor((n % 1_000) / 100);
    const rest = n % 100;

    if (crore) parts.push(`${words(crore)} Crore`);
    if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
    if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
    if (hundred) parts.push(`${ONES[hundred]} Hundred`);
    if (rest) parts.push(twoDigits(rest));
    return parts.join(' ');
  }

  const sign = (amount ?? 0) < 0 ? 'Minus ' : '';
  const head = `${sign}${unit} ${words(whole)}`;
  return fraction
    ? `${head} and ${twoDigits(fraction)} ${sub} only`
    : `${head} only`;
}

/* -------------------------------------------------------------------------- */
/* Tax grouping                                                                */
/* -------------------------------------------------------------------------- */

interface TaxRow {
  name: string;
  rate: number;
  amount: number;
}

/**
 * The per-rate tax rows for the totals block.
 *
 * Keyed on name AND rate, which is the fix 0620 forces: the old version keyed
 * on name alone, so an invoice carrying CGST at 9% and CGST at 2.5% collapsed
 * both into one row and printed whichever rate it met first. The amounts still
 * summed correctly, so it looked right and was unauditable.
 */
function taxRows(invoice: InvoiceDetail): TaxRow[] {
  const byKey = new Map<string, TaxRow>();
  for (const line of invoice.lines) {
    for (const comp of line.taxComponents) {
      const key = `${comp.name}@${comp.rate}`;
      const existing = byKey.get(key);
      if (existing) existing.amount += comp.amount;
      else byKey.set(key, { name: comp.name, rate: comp.rate, amount: comp.amount });
    }
  }
  return [...byKey.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.rate - b.rate,
  );
}

interface HsnRow {
  hsnSac: string;
  /** The line's combined GST rate — 18, 5, 12. One row per code per rate. */
  rate: number;
  taxableValue: number;
  components: Map<string, { rate: number; amount: number }>;
  taxTotal: number;
}

/**
 * Taxable value and tax, per HSN/SAC PER RATE.
 *
 * This is the table a GST return is actually filed from, and the reason it can
 * now be printed at all: before 0620 every line shared one SAC code, so the
 * summary would have had exactly one row and told nobody anything.
 *
 * ── Why the key is the code AND the rate ──────────────────────────────────
 * Grouping on the code alone looks right and is wrong the moment two services
 * share a SAC at different rates, which is exactly what 998413 does here —
 * email at 5% beside push at 12%. Both land in one row, whose CGST cell can
 * carry only one rate, so it prints the first one met and silently reports
 * ₹0.01 of 5% tax and ₹0.00 of 12% tax as though both were 2.5%. The amounts
 * still sum correctly, which is what makes it unauditable rather than obviously
 * broken. GSTR-1 wants a line per HSN per rate in any case, so the statutory
 * shape and the correct shape are the same one.
 *
 * Suppressed entirely when there is one code at one rate, where it would merely
 * repeat the totals immediately above it.
 */
function hsnRows(invoice: InvoiceDetail, fallbackHsn: string): HsnRow[] {
  const byKey = new Map<string, HsnRow>();
  for (const line of invoice.lines) {
    const code = line.hsnSac ?? fallbackHsn;
    // The line's own rate: CGST 9 + SGST 9 is an 18% supply, IGST 18 likewise,
    // so summing the components gives the figure a return asks for.
    const rate = line.taxComponents.reduce((sum, c) => sum + c.rate, 0);
    const key = `${code}@${rate}`;

    let row = byKey.get(key);
    if (!row) {
      row = { hsnSac: code, rate, taxableValue: 0, components: new Map(), taxTotal: 0 };
      byKey.set(key, row);
    }
    row.taxableValue += line.amount;
    row.taxTotal += line.taxAmount;
    for (const comp of line.taxComponents) {
      const existing = row.components.get(comp.name);
      if (existing) existing.amount += comp.amount;
      else row.components.set(comp.name, { rate: comp.rate, amount: comp.amount });
    }
  }
  return [...byKey.values()].sort(
    (a, b) => a.hsnSac.localeCompare(b.hsnSac) || a.rate - b.rate,
  );
}

/* -------------------------------------------------------------------------- */
/* The document                                                                */
/* -------------------------------------------------------------------------- */

export function invoiceDocumentHtml(
  invoice: InvoiceDetail,
  seller: BillingSeller,
  /**
   * The QR, pre-rendered by `invoiceQr()`.
   *
   * Passed in rather than computed here because this module is deliberately
   * synchronous and import-free: generating the code is async and pulls in the
   * `qrcode` package, which would land in every bundle that only wanted to
   * print. Omitted, the document simply has no QR panel — the invoice is still
   * complete and valid without one.
   */
  qr?: InvoiceQr | null,
): string {
  const currency = invoice.currency ?? seller.currency ?? 'INR';
  const taxes = taxRows(invoice);
  const hsn = hsnRows(invoice, seller.hsnSac);
  const showHsnSummary = hsn.length > 1 || taxes.length > 2;
  const settled = invoice.balance <= 0 && invoice.amountPaid > 0;

  const lineRows = invoice.lines
    .map(
      (line) => `
        <tr>
          <td class="num muted">${line.lineNo}</td>
          <td>
            <div class="desc">${esc(line.description)}</div>
            ${line.detail ? `<div class="muted">${esc(line.detail)}</div>` : ''}
          </td>
          <td class="num">${esc(line.hsnSac ?? seller.hsnSac)}</td>
          <td class="num">${qty(line.quantity)}</td>
          <td class="num">${unitPrice(line.unitPrice, currency)}</td>
          <td class="num">${money(line.amount, currency)}</td>
          <td class="num">${
            line.taxComponents.length
              ? `${line.taxComponents.reduce((sum, c) => sum + c.rate, 0)}%`
              : '—'
          }</td>
          <td class="num">${money(line.taxAmount, currency)}</td>
        </tr>`,
    )
    .join('');

  const taxLines = taxes
    .map(
      (t) => `
        <tr>
          <td class="label">${esc(t.name)} @ ${t.rate}%</td>
          <td class="num">${money(t.amount, currency)}</td>
        </tr>`,
    )
    .join('');

  const hsnNames = [...new Set(hsn.flatMap((r) => [...r.components.keys()]))];
  const hsnTable = showHsnSummary
    ? `
  <table class="lines hsn">
    <thead>
      <tr>
        <th>HSN / SAC</th>
        <th class="num">Rate</th>
        <th class="num">Taxable value</th>
        ${hsnNames.map((n) => `<th class="num">${esc(n)}</th>`).join('')}
        <th class="num">Total tax</th>
      </tr>
    </thead>
    <tbody>
      ${hsn
        .map(
          (row) => `
        <tr>
          <td class="num">${esc(row.hsnSac)}</td>
          <td class="num">${row.rate}%</td>
          <td class="num">${money(row.taxableValue, currency)}</td>
          ${hsnNames
            .map((n) => {
              const c = row.components.get(n);
              return `<td class="num">${c ? money(c.amount, currency) : '—'}</td>`;
            })
            .join('')}
          <td class="num">${money(row.taxTotal, currency)}</td>
        </tr>`,
        )
        .join('')}
    </tbody>
  </table>`
    : '';

  const sellerAddress = [
    seller.addressLine1,
    seller.addressLine2,
    [seller.city, seller.postalCode].filter(Boolean).join(' '),
    seller.state,
  ]
    .filter(Boolean)
    .map((l) => esc(l))
    .join('<br/>');

  const sellerContact = [
    seller.phone ? esc(seller.phone) : '',
    seller.email ? esc(seller.email) : '',
    seller.website ? esc(seller.website) : '',
  ]
    .filter(Boolean)
    .join(' &nbsp;·&nbsp; ');

  const sellerMeta = [
    seller.gstin ? `GSTIN: ${esc(seller.gstin)}` : '',
    seller.pan ? `PAN: ${esc(seller.pan)}` : '',
  ]
    .filter(Boolean)
    .join(' &nbsp;·&nbsp; ');

  const buyerAddress = [
    invoice.account?.addressLine1,
    invoice.account?.addressLine2,
    [invoice.account?.city, invoice.account?.postalCode].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .map((l) => esc(l))
    .join('<br/>');

  /*
    "Place of supply: inter-state" was the old fallback here, and it was the
    document repeating the generator's bug back at the reader: with no home
    state set, everything was inter-state. Stating the tax treatment the
    invoice actually carries is both truthful and the thing an auditor reads.
  */
  const supplyLabel =
    invoice.taxKind === 'gst_intra'
      ? 'Intra-state (CGST + SGST)'
      : invoice.taxKind === 'gst_inter'
        ? 'Inter-state (IGST)'
        : invoice.taxKind === 'none'
          ? 'Not taxable'
          : invoice.taxKind === 'zero_rated'
            ? 'Zero-rated'
            : '—';

  const bankBlock = [
    seller.bankAccountName ? `<div>${esc(seller.bankAccountName)}</div>` : '',
    seller.bankAccountNumber ? `<div>A/c <strong>${esc(seller.bankAccountNumber)}</strong></div>` : '',
    seller.bankIfsc ? `<div>IFSC ${esc(seller.bankIfsc)}</div>` : '',
    [seller.bankName, seller.bankBranch].filter(Boolean).length
      ? `<div class="muted">${esc([seller.bankName, seller.bankBranch].filter(Boolean).join(', '))}</div>`
      : '',
    seller.upiVpa ? `<div class="muted">UPI ${esc(seller.upiVpa)}</div>` : '',
  ]
    .filter(Boolean)
    .join('');

  const qrPanel = qr
    ? `
      <div class="qr">
        <img src="${esc(qr.dataUrl)}" alt="${
          qr.kind === 'upi' ? 'Scan to pay by UPI' : 'Invoice reference'
        }" />
        <div class="qr-cap">${
          qr.kind === 'upi'
            ? `Scan to pay<br/><strong>${money(invoice.balance, currency)}</strong>`
            : 'Invoice<br/>reference'
        }</div>
      </div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(invoice.number ?? 'Invoice')}</title>
<style>
  /* A4, declared. Headless Chrome otherwise renders US Letter — see the note
     at the top of this module. 12mm all round leaves room for a filing punch
     and still fits the eight-column line table without shrinking the type. */
  @page { size: A4; margin: 12mm; }

  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    color: #1f2430;
    font-size: 10.5px;
    line-height: 1.45;
    /* On screen (the print frame) the page has no @page margin, so the body
       supplies it. In the PDF the @page margin applies and this adds nothing,
       because the width is already constrained. */
    padding: 0;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet { width: 100%; }

  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 18px; border-bottom: 2px solid #1f2430; padding-bottom: 12px; }
  .seller-name { font-size: 16px; font-weight: 700; letter-spacing: -0.01em; }
  .muted { color: #6b7280; font-size: 9.5px; }
  .title { text-align: right; flex-shrink: 0; }
  .title h1 { margin: 0; font-size: 17px; letter-spacing: 0.09em; text-transform: uppercase; }
  .title .num { font-size: 12px; font-weight: 700; margin-top: 2px; }
  .pill { display: inline-block; margin-top: 5px; padding: 2px 7px; border-radius: 3px; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
  .pill.paid { background: #dcfce7; color: #166534; }
  .pill.due  { background: #fef3c7; color: #92400e; }

  .meta { display: flex; justify-content: space-between; gap: 16px; margin-top: 14px; }
  .meta .block { flex: 1; min-width: 0; }
  .meta .block.tight { flex: 0 0 31%; }
  .eyebrow { font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.07em; color: #6b7280; margin-bottom: 3px; font-weight: 600; }
  .kv { display: flex; justify-content: space-between; gap: 10px; }
  .kv span:first-child { color: #6b7280; }

  table.lines { width: 100%; border-collapse: collapse; margin-top: 16px; }
  table.lines th { text-align: left; font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; border-bottom: 1px solid #d1d5db; padding: 5px 6px; font-weight: 600; }
  table.lines td { padding: 6px; border-bottom: 1px solid #eef0f3; vertical-align: top; }
  /* Rows must not be split across a page break, or a description orphans from
     its own amount. */
  table.lines tr { page-break-inside: avoid; break-inside: avoid; }
  table.lines thead { display: table-header-group; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .desc { font-weight: 600; }
  table.hsn { margin-top: 14px; }
  table.hsn th:first-child, table.hsn td:first-child { text-align: left; }

  .foot-grid { display: flex; gap: 18px; margin-top: 16px; page-break-inside: avoid; break-inside: avoid; }
  .pay { flex: 1; min-width: 0; }
  .totals { flex: 0 0 44%; }
  .totals table { width: 100%; border-collapse: collapse; }
  .totals td { padding: 3px 6px; }
  .totals td.label { color: #6b7280; }
  .totals tr.grand td { border-top: 1.5px solid #1f2430; font-weight: 700; font-size: 12px; padding-top: 6px; }
  .totals tr.bal td { font-weight: 700; border-top: 1px solid #eef0f3; }

  .words { margin-top: 10px; padding: 7px 9px; background: #f8fafc; border-left: 2.5px solid #1f2430; font-size: 9.5px; }
  .words strong { font-weight: 700; }

  .paybox { display: flex; gap: 12px; align-items: flex-start; }
  .bank { font-size: 9.5px; line-height: 1.5; }
  .qr { flex-shrink: 0; text-align: center; }
  .qr img { width: 76px; height: 76px; display: block; }
  .qr-cap { font-size: 8px; color: #6b7280; margin-top: 2px; line-height: 1.3; }

  .terms { margin-top: 14px; display: flex; gap: 18px; page-break-inside: avoid; break-inside: avoid; }
  .terms .block { flex: 1; min-width: 0; }
  .terms p { margin: 0; white-space: pre-line; font-size: 9px; color: #4b5563; }

  .foot { margin-top: 16px; border-top: 1px solid #eef0f3; padding-top: 9px; color: #6b7280; font-size: 8.5px; }
  .sign { margin-top: 26px; text-align: right; font-size: 9.5px; }
  .sign .rule { display: inline-block; border-top: 1px solid #9ca3af; padding-top: 3px; min-width: 150px; }
</style>
</head>
<body>
<div class="sheet">
  <div class="head">
    <div>
      <div class="seller-name">${esc(seller.legalName)}</div>
      ${sellerAddress ? `<div class="muted">${sellerAddress}</div>` : ''}
      ${sellerContact ? `<div class="muted">${sellerContact}</div>` : ''}
      ${sellerMeta ? `<div class="muted" style="margin-top:3px">${sellerMeta}</div>` : ''}
    </div>
    <div class="title">
      <h1>Tax Invoice</h1>
      <div class="num">${esc(invoice.number ?? 'Not yet issued')}</div>
      <span class="pill ${settled ? 'paid' : 'due'}">${esc(INVOICE_STATUS_LABELS[invoice.status])}</span>
    </div>
  </div>

  <div class="meta">
    <div class="block">
      <div class="eyebrow">Billed to</div>
      <div><strong>${esc(invoice.account?.legalName ?? invoice.schoolName)}</strong></div>
      ${invoice.schoolCode ? `<div class="muted">${esc(invoice.schoolCode)}</div>` : ''}
      ${buyerAddress ? `<div class="muted">${buyerAddress}</div>` : ''}
      ${invoice.account?.gstin ? `<div class="muted">GSTIN: ${esc(invoice.account.gstin)}</div>` : ''}
    </div>
    <div class="block tight">
      <div class="eyebrow">Invoice</div>
      <div class="kv"><span>Issued</span><strong>${date(invoice.issuedAt ? invoice.issuedAt.slice(0, 10) : null)}</strong></div>
      <div class="kv"><span>Due</span><strong>${date(invoice.dueDate)}</strong></div>
      ${invoice.poNumber ? `<div class="kv"><span>Order</span><strong>${esc(invoice.poNumber)}</strong></div>` : ''}
      ${invoice.cycle ? `<div class="kv"><span>Billed</span><strong>${esc(BILLING_CYCLE_LABELS[invoice.cycle])}</strong></div>` : ''}
    </div>
    <div class="block tight">
      <div class="eyebrow">Supply</div>
      <div class="kv"><span>Treatment</span><strong>${esc(supplyLabel)}</strong></div>
      <div class="kv"><span>Place</span><strong>${esc(invoice.placeOfSupply ?? '—')}</strong></div>
      ${
        invoice.periodStart && invoice.periodEnd
          ? `<div class="kv"><span>Service</span><strong>${date(invoice.periodStart)} – ${date(invoice.periodEnd)}</strong></div>`
          : ''
      }
      ${
        /*
          The usage window, when there is one. Subscription is billed in
          advance and usage in arrears (0620 §7), so an invoice dated December
          charges November's messages — and without this line the only honest
          question a reader can ask ("why does December say 1,132 emails") has no
          answer on the page.
        */
        invoice.usagePeriodStart && invoice.usagePeriodEnd
          ? `<div class="kv"><span>Usage</span><strong>${date(invoice.usagePeriodStart)} – ${date(invoice.usagePeriodEnd)}</strong></div>`
          : ''
      }
    </div>
  </div>

  <table class="lines">
    <thead>
      <tr>
        <th class="num">#</th>
        <th>Description</th>
        <th class="num">HSN/SAC</th>
        <th class="num">Qty</th>
        <th class="num">Rate</th>
        <th class="num">Taxable</th>
        <th class="num">GST</th>
        <th class="num">Tax</th>
      </tr>
    </thead>
    <tbody>${lineRows}</tbody>
  </table>

  ${hsnTable}

  <div class="foot-grid">
    <div class="pay">
      ${
        bankBlock || qrPanel
          ? `<div class="eyebrow">Payment</div>
             <div class="paybox">
               ${bankBlock ? `<div class="bank">${bankBlock}</div>` : '<div class="bank"></div>'}
               ${qrPanel}
             </div>`
          : ''
      }
    </div>
    <div class="totals">
      <table>
        <tr><td class="label">Taxable value</td><td class="num">${money(invoice.subtotal, currency)}</td></tr>
        ${
          invoice.discountTotal > 0
            ? `<tr><td class="label">Discount</td><td class="num">−${money(invoice.discountTotal, currency)}</td></tr>`
            : ''
        }
        ${taxLines}
        <tr class="grand"><td>Total</td><td class="num">${money(invoice.total, currency)}</td></tr>
        ${
          invoice.amountPaid > 0
            ? `<tr><td class="label">Paid</td><td class="num">${money(invoice.amountPaid, currency)}</td></tr>`
            : ''
        }
        <tr class="bal"><td>Balance due</td><td class="num">${money(invoice.balance, currency)}</td></tr>
      </table>
    </div>
  </div>

  <div class="words"><strong>${esc(amountInWords(invoice.total, currency))}</strong></div>

  ${
    seller.invoiceTerms || seller.invoiceNotes
      ? `<div class="terms">
          ${
            seller.invoiceTerms
              ? `<div class="block"><div class="eyebrow">Terms</div><p>${esc(seller.invoiceTerms)}</p></div>`
              : ''
          }
          ${
            seller.invoiceNotes
              ? `<div class="block"><div class="eyebrow">Notes</div><p>${esc(seller.invoiceNotes)}</p></div>`
              : ''
          }
        </div>`
      : ''
  }

  <div class="sign"><span class="rule">For ${esc(seller.legalName)}</span></div>

  <div class="foot">
    This is a computer-generated tax invoice and needs no signature.${
      seller.gstin ? ` Supplier GSTIN ${esc(seller.gstin)}.` : ''
    } Amounts in ${esc(currency)}.${
      qr?.kind === 'upi'
        ? ' The QR code is a UPI payment request for the balance shown; it is not an e-invoice (IRN) code.'
        : ''
    }
  </div>
</div>
</body>
</html>`;
}
