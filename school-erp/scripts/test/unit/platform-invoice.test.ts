/**
 * The arithmetic and the words on a platform tax invoice.
 *
 * ── Why these three things are tested and not reviewed ────────────────────
 * All three are code that produces a number or a sentence on a document a
 * school's accountant reads, and all three fail silently — the invoice still
 * renders, still adds up on casual inspection, and is wrong.
 *
 *   THE GST SPLIT. `billing_gst_split` in migration 0620 is the SQL that
 *   decides CGST+SGST versus IGST, and its halving rule is the subtle part:
 *   CGST is rounded and SGST takes the REMAINDER, so the two always sum to the
 *   tax. Rounding both halves independently puts ₹18.01 of tax on an invoice as
 *   9.01 + 9.01 = 18.02, and the invoice then disagrees with its own total by a
 *   paisa in a way that fails a GST return rather than a reader. The migration
 *   self-verifies that rule in the database; this file asserts the same rule
 *   over a range of values, because the one the migration checks is the one
 *   that was thought of.
 *
 *   AMOUNT IN WORDS. Required on the document, and the only part of it that
 *   cannot be altered by changing a single digit. The Indian scale groups
 *   2-2-3 — crore, lakh, thousand — which is not what any built-in formatter
 *   does, so it is hand-written and therefore worth testing at every boundary
 *   where a group appears or disappears.
 *
 *   THE UPI QR PAYLOAD. A QR encoding the wrong amount is money taken
 *   incorrectly. The rules worth pinning are the four refusals: no VPA, not
 *   INR, nothing left to pay, and no invoice number — and that the amount
 *   encoded is the BALANCE, never the total, because a part-paid invoice
 *   scanned for its total is overpaid.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { amountInWords, invoiceDocumentHtml } from '@/features/platform/billing/invoice-document';
import { invoiceQrPayload } from '@/features/platform/billing/invoice-qr';
import {
  sellerFromSettings,
  type BillingSeller,
  type InvoiceDetail,
} from '@/features/platform/billing/types';

/* -------------------------------------------------------------------------- */
/* The GST split, as the database computes it                                  */
/* -------------------------------------------------------------------------- */

/**
 * A faithful port of `public.billing_gst_split` (0620 §4).
 *
 * Duplicating it is the point: the test is that THIS rule is the right rule,
 * and a test that called the database would pass whatever the database did.
 * The port is nine lines; if it and the SQL ever diverge, the migration's own
 * self-verification block is what catches it on the way in.
 */
function gstSplit(amount: number, rate: number, intra: boolean) {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  if (rate <= 0) return { tax: 0, kind: 'none', components: [] as { name: string; rate: number; amount: number }[] };

  const tax = round2((amount * rate) / 100);
  if (intra) {
    const half = round2(tax / 2);
    return {
      tax,
      kind: 'gst_intra',
      components: [
        { name: 'CGST', rate: rate / 2, amount: half },
        { name: 'SGST', rate: rate / 2, amount: round2(tax - half) },
      ],
    };
  }
  return { tax, kind: 'gst_inter', components: [{ name: 'IGST', rate, amount: tax }] };
}

test('an intra-state split always sums back to the tax', () => {
  /*
    Every amount from ₹0.01 to ₹200 in paisa steps, at the four rates Indian
    GST actually uses. The failure this catches is an odd tax — any tax whose
    paisa figure is odd cannot be halved evenly — and there are hundreds of
    them in this range, which is more than anybody would pick by hand.
  */
  for (const rate of [5, 12, 18, 28]) {
    for (let paise = 1; paise <= 20_000; paise += 1) {
      const amount = paise / 100;
      const split = gstSplit(amount, rate, true);
      const summed = split.components.reduce((sum, c) => sum + c.amount, 0);
      assert.equal(
        Math.round(summed * 100),
        Math.round(split.tax * 100),
        `CGST + SGST != tax for ₹${amount} @ ${rate}%`,
      );
      assert.equal(split.components.length, 2);
      assert.deepEqual(
        split.components.map((c) => c.name),
        ['CGST', 'SGST'],
      );
    }
  }
});

test('the odd-paisa case lands on the half the migration promises', () => {
  // ₹100.05 at 18% is ₹18.009 -> ₹18.01, which must halve 9.01 + 9.00 and not
  // 9.01 + 9.01. This is the exact case 0620's self-verification block asserts.
  const split = gstSplit(100.05, 18, true);
  assert.equal(split.tax, 18.01);
  assert.equal(split.components[0].amount, 9.01);
  assert.equal(split.components[1].amount, 9);
});

test('an inter-state split is one IGST component at the full rate', () => {
  const split = gstSplit(9240, 18, false);
  assert.equal(split.kind, 'gst_inter');
  assert.equal(split.components.length, 1);
  assert.equal(split.components[0].name, 'IGST');
  assert.equal(split.components[0].rate, 18);
  assert.equal(split.components[0].amount, 1663.2);
});

test('a zero rate is not taxed, rather than taxed at zero', () => {
  const split = gstSplit(9240, 0, true);
  assert.equal(split.kind, 'none');
  assert.equal(split.tax, 0);
  assert.deepEqual(split.components, []);
});

test('one invoice can carry several rates and still add up', () => {
  /*
    The case the whole of 0620 exists for: software at 18% beside resold
    messaging at a different rate, on one invoice. Totals are the sums of the
    LINES, so this asserts what the generator asserts.
  */
  const lines = [
    { amount: 9240, rate: 18 },
    { amount: 0.1, rate: 5 },
    { amount: 0.02, rate: 12 },
  ];
  const splits = lines.map((l) => gstSplit(l.amount, l.rate, true));

  const subtotal = lines.reduce((sum, l) => sum + l.amount, 0);
  const taxTotal = splits.reduce((sum, s) => sum + s.tax, 0);

  assert.equal(Math.round(subtotal * 100) / 100, 9240.12);
  assert.equal(Math.round(taxTotal * 100) / 100, 1663.21);
  assert.equal(Math.round((subtotal + taxTotal) * 100) / 100, 10903.33);
});

/* -------------------------------------------------------------------------- */
/* Amount in words                                                             */
/* -------------------------------------------------------------------------- */

test('the rupee figure reads on the Indian scale', () => {
  const cases: [number, string][] = [
    [0, 'Rupees Zero only'],
    [1, 'Rupees One only'],
    [19, 'Rupees Nineteen only'],
    [20, 'Rupees Twenty only'],
    [21, 'Rupees Twenty One only'],
    [100, 'Rupees One Hundred only'],
    [101, 'Rupees One Hundred One only'],
    [999, 'Rupees Nine Hundred Ninety Nine only'],
    [1_000, 'Rupees One Thousand only'],
    [10_000, 'Rupees Ten Thousand only'],
    // The boundary a Western scale gets wrong: 100,000 is One Lakh, not One
    // Hundred Thousand.
    [100_000, 'Rupees One Lakh only'],
    [109_000, 'Rupees One Lakh Nine Thousand only'],
    [1_00_00_000, 'Rupees One Crore only'],
    [1_23_45_678, 'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight only'],
  ];
  for (const [amount, expected] of cases) {
    assert.equal(amountInWords(amount), expected, `for ${amount}`);
  }
});

test('paise are named, and only when there are any', () => {
  assert.equal(amountInWords(10_903.33), 'Rupees Ten Thousand Nine Hundred Three and Thirty Three Paise only');
  assert.equal(amountInWords(10_903), 'Rupees Ten Thousand Nine Hundred Three only');
  // A total that rounds to a whole rupee must not print "and Zero Paise".
  assert.equal(amountInWords(99.999), 'Rupees One Hundred only');
});

test('a non-rupee currency is named rather than silently called rupees', () => {
  assert.equal(amountInWords(5.5, 'USD'), 'USD Five and Fifty Cents only');
});

/* -------------------------------------------------------------------------- */
/* The invoice QR                                                              */
/* -------------------------------------------------------------------------- */

const SELLER: BillingSeller = {
  ...sellerFromSettings(null),
  legalName: 'EduOrbiq Technologies',
  gstin: '33AABCE1234F1Z5',
  upiVpa: 'eduorbiq@hdfcbank',
  upiPayeeName: 'EduOrbiq Technologies',
};

function invoice(overrides: Partial<InvoiceDetail> = {}): InvoiceDetail {
  return {
    id: 'inv-1',
    number: 'INV/2026-27/00004',
    schoolId: 'school-1',
    schoolName: 'Demo School',
    schoolCode: 'DEMO',
    kind: 'subscription',
    status: 'open',
    cycle: 'monthly',
    currency: 'INR',
    subtotal: 9240.12,
    discountTotal: 0,
    taxTotal: 1663.21,
    total: 10_903.33,
    amountPaid: 0,
    balance: 10_903.33,
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    usagePeriodStart: '2026-11-01',
    usagePeriodEnd: '2026-11-30',
    issuedAt: '2026-12-01T00:00:00Z',
    dueDate: '2026-12-16',
    paidAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    daysToDue: 15,
    purchaseOrderId: 'po-1',
    poNumber: 'PO/2026-27/00001',
    studentCount: 77,
    billableStudents: 77,
    ratePerStudent: 120,
    countedOn: '2026-12-01',
    approvedAt: null,
    approvedByName: null,
    rejectionReason: null,
    placeOfSupply: '33',
    taxKind: 'gst_intra',
    voidReason: null,
    writeOffReason: null,
    notes: null,
    account: null,
    lines: [],
    payments: [],
    credits: [],
    ...overrides,
  };
}

test('an issued rupee invoice with a balance encodes a UPI payment request', () => {
  const { kind, payload } = invoiceQrPayload(invoice(), SELLER);
  assert.equal(kind, 'upi');

  const params = new URLSearchParams(payload.slice(payload.indexOf('?') + 1));
  assert.ok(payload.startsWith('upi://pay?'));
  assert.equal(params.get('pa'), 'eduorbiq@hdfcbank');
  assert.equal(params.get('cu'), 'INR');
  assert.equal(params.get('tr'), 'INV/2026-27/00004');
  // Plain, ungrouped, two decimals — "10,903.33" is rejected by every UPI app.
  assert.equal(params.get('am'), '10903.33');
  assert.ok(!params.get('am')!.includes(','));
});

test('the QR asks for the balance, never the total', () => {
  const partly = invoice({ amountPaid: 10_000, balance: 903.33, status: 'partially_paid' });
  const params = new URLSearchParams(
    invoiceQrPayload(partly, SELLER).payload.split('?')[1],
  );
  assert.equal(params.get('am'), '903.33');
});

test('four states fall back to a reference QR rather than a payment request', () => {
  const noVpa = invoiceQrPayload(invoice(), { ...SELLER, upiVpa: null });
  assert.equal(noVpa.kind, 'reference');

  const settled = invoiceQrPayload(invoice({ balance: 0, amountPaid: 10_903.33, status: 'paid' }), SELLER);
  assert.equal(settled.kind, 'reference');
  assert.match(settled.payload, /Paid in full/);

  // UPI is an INR-only rail; a dollar invoice must not look scannable.
  const foreign = invoiceQrPayload(invoice({ currency: 'USD' }), SELLER);
  assert.equal(foreign.kind, 'reference');

  // Pre-issue: no number to quote, and not a debt yet.
  const pending = invoiceQrPayload(
    invoice({ number: null, status: 'pending_approval' }),
    SELLER,
  );
  assert.equal(pending.kind, 'reference');
});

test('the reference QR names the invoice it belongs to', () => {
  const { payload } = invoiceQrPayload(invoice(), { ...SELLER, upiVpa: null });
  assert.match(payload, /EduOrbiq Technologies/);
  assert.match(payload, /GSTIN 33AABCE1234F1Z5/);
  assert.match(payload, /Invoice INV\/2026-27\/00004/);
  assert.match(payload, /INR 10903\.33/);
});

/* -------------------------------------------------------------------------- */
/* The shared seller mapper                                                    */
/* -------------------------------------------------------------------------- */

test('the seller mapper fills every field from nothing', () => {
  /*
    `sellerFromSettings(null)` is the fallback both the console and the tenant
    module stand on. The assertion is that it is COMPLETE: the two used to build
    this object separately, and 0620 added fifteen columns — so a field missing
    here is a blank bank block and a missing QR on a real downloaded invoice,
    with nothing to warn anybody.
  */
  const seller = sellerFromSettings(null);
  for (const [key, value] of Object.entries(seller)) {
    assert.notEqual(value, undefined, `${key} is undefined in the fallback seller`);
  }
  assert.equal(seller.legalName, 'EduOrbiq Technologies');
  assert.equal(seller.hsnSac, '998314');
  assert.equal(seller.currency, 'INR');
});

test('the seller mapper reads the payment block the QR needs', () => {
  const seller = sellerFromSettings({
    seller_legal_name: 'Acme Software',
    upi_vpa: 'acme@icici',
    bank_ifsc: 'ICIC0001234',
    invoice_terms: 'Due in 15 days.',
  });
  assert.equal(seller.legalName, 'Acme Software');
  assert.equal(seller.upiVpa, 'acme@icici');
  assert.equal(seller.bankIfsc, 'ICIC0001234');
  assert.equal(seller.invoiceTerms, 'Due in 15 days.');
  assert.equal(seller.bankName, null);
});

/* -------------------------------------------------------------------------- */
/* The HSN summary                                                             */
/* -------------------------------------------------------------------------- */

test('two services sharing one SAC at different rates get a row each', () => {
  /*
    The regression this pins. 998413 carries both email at 5% and push at 12%
    on the same invoice. Grouping the summary on the SAC alone put both in one
    row, whose CGST cell can hold only one rate — so it printed whichever it
    met first and reported the 12% supply as 2.5%. The amounts still summed
    correctly, which is what made it unauditable rather than obviously broken.
    GSTR-1 wants a line per HSN per rate anyway.
  */
  const html = invoiceDocumentHtml(
    invoice({
      lines: [
        {
          id: 'l1', lineNo: 1, description: 'School ERP subscription', detail: null,
          hsnSac: '998314', quantity: 77, unitPrice: 120, discount: 0, amount: 9240,
          taxComponents: [
            { name: 'CGST', rate: 9, amount: 831.6 },
            { name: 'SGST', rate: 9, amount: 831.6 },
          ],
          taxAmount: 1663.2,
        },
        {
          id: 'l2', lineNo: 2, description: 'Email messages', detail: null,
          hsnSac: '998413', quantity: 2, unitPrice: 0.05, discount: 0, amount: 0.1,
          taxComponents: [
            { name: 'CGST', rate: 2.5, amount: 0.01 },
            { name: 'SGST', rate: 2.5, amount: 0 },
          ],
          taxAmount: 0.01,
        },
        {
          id: 'l3', lineNo: 3, description: 'Push notifications', detail: null,
          hsnSac: '998413', quantity: 2, unitPrice: 0.01, discount: 0, amount: 0.02,
          taxComponents: [
            { name: 'CGST', rate: 6, amount: 0 },
            { name: 'SGST', rate: 6, amount: 0 },
          ],
          taxAmount: 0,
        },
      ],
    }),
    SELLER,
  );

  const summary = html.slice(html.indexOf('class="lines hsn"'));
  const body = summary.slice(summary.indexOf('<tbody>'), summary.indexOf('</tbody>'));
  const rows = body.split('<tr>').filter((r) => r.includes('<td'));

  // Three rows, not two: one SAC appears twice because it is taxed twice over.
  assert.equal(rows.length, 3, 'expected one row per HSN per rate');
  assert.ok(rows[0].includes('998314') && rows[0].includes('18%'));
  assert.ok(rows[1].includes('998413') && rows[1].includes('5%'));
  assert.ok(rows[2].includes('998413') && rows[2].includes('12%'));

  // And the 12% supply must not be labelled with the 5% one's rate.
  assert.ok(!rows[2].includes('5%'), 'the 12% row borrowed the 5% row\'s rate');
});

test('the document declares A4 and carries the QR it was given', () => {
  const html = invoiceDocumentHtml(invoice(), SELLER, {
    kind: 'upi',
    payload: 'upi://pay?pa=x',
    dataUrl: 'data:image/png;base64,AAAA',
  });
  /*
    Without `@page { size: A4 }` headless Chrome renders US Letter, which is
    18mm shorter — so a one-page invoice with a full totals block reflows onto
    two and the second page carries the footer alone.
  */
  assert.match(html, /@page\s*{\s*size:\s*A4/);
  assert.ok(html.includes('data:image/png;base64,AAAA'));
  assert.match(html, /Scan to pay/);
  // The reader must not be able to mistake it for a registered e-invoice.
  assert.match(html, /not an e-invoice \(IRN\) code/);
});

test('an invoice with one rate suppresses the HSN summary', () => {
  // It would merely repeat the totals block directly above it.
  const html = invoiceDocumentHtml(
    invoice({
      lines: [
        {
          id: 'l1', lineNo: 1, description: 'School ERP subscription', detail: null,
          hsnSac: '998314', quantity: 77, unitPrice: 120, discount: 0, amount: 9240,
          taxComponents: [
            { name: 'CGST', rate: 9, amount: 831.6 },
            { name: 'SGST', rate: 9, amount: 831.6 },
          ],
          taxAmount: 1663.2,
        },
      ],
    }),
    SELLER,
  );
  assert.ok(!html.includes('class="lines hsn"'));
});
