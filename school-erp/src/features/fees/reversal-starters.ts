import type { TemplateKind } from '@/types/database';

/**
 * The two designs a school starts from when money goes the other way (0276).
 *
 * ── Why they are one file ──────────────────────────────────────────────────
 * A cancellation note and a refund voucher are the same document with a
 * different verb. Both name a receipt, both name an amount coming off, both
 * carry a reason somebody will be asked about, and both need a signature block
 * because both are evidence that money left. Writing them apart would produce
 * two layouts that drifted — and a family who receives one of each in the same
 * week should not be able to tell they came from different afternoons.
 *
 * They are still two `kind`s and two registers, because they are not the same
 * EVENT: a cancellation says the receipt should never have stood, and a refund
 * says it stood and the money has now gone back. A school reconciles those in
 * different columns.
 *
 * ── The rules every starter here follows ───────────────────────────────────
 * Inline styles, because `<style>` is a forbidden tag and the first Save would
 * strip it. Only tokens the print path actually answers — a token nothing fills
 * renders as itself and looks like a bug on a document handed to a parent. And
 * two copies on the sheet, Office and Student, because the office keeps one:
 * this is the paper that explains a hole in the receipt book, and the copy that
 * stays behind is the one an auditor asks for.
 *
 * ── Why the reason is given a whole band ───────────────────────────────────
 * "Cheque returned unpaid" and "admission withdrawn before term" are the same
 * length as a fee head and mean entirely different things to whoever reads this
 * next year. Squeezed into a table cell it wraps to nothing; given a band it is
 * the second thing on the page after the amount, which is the order somebody
 * actually reads it in.
 */

const SHEET =
  'border:1px solid #333;padding:10px 12px;margin-bottom:9px;' +
  'font-family:system-ui,sans-serif;font-size:11px;line-height:1.45;color:#111';
const TAG = 'text-align:right;font-size:9px;font-weight:bold;letter-spacing:.06em';
const SCHOOL = 'text-align:center;font-size:14px;font-weight:bold';
const ADDR = 'text-align:center;font-size:9px';
const TITLE =
  'text-align:center;font-weight:bold;letter-spacing:.08em;' +
  'border-top:1px solid #333;border-bottom:1px solid #333;' +
  'margin-top:6px;margin-bottom:6px;padding-top:3px;padding-bottom:3px';
const TABLE = 'width:100%;border-collapse:collapse';
const CELL = 'border:1px solid #333;padding:3px 5px';
const KEY = `${CELL};font-weight:bold;width:20%`;
const BAND = 'border:1px solid #333;border-top:0;padding:3px 5px';
const AMOUNT =
  'border:1px solid #333;border-top:0;padding:5px;text-align:center;' +
  'font-size:13px;font-weight:bold';
const SIGN =
  'margin-top:18px;display:flex;justify-content:space-between;font-size:9px;font-weight:bold';

/**
 * One copy of the sheet.
 *
 * `voided` is the diagonal stamp, and only the cancellation note gets it: a
 * refund voucher is not a void document, it is a live instruction to pay money
 * out, and stamping it CANCELLED would be actively wrong on the one paper that
 * has to survive an audit.
 */
function sheet(options: {
  label: string;
  title: string;
  numberLabel: string;
  numberToken: string;
  amountLabel: string;
  reasonLabel: string;
  approvedLabel: string;
  voided: boolean;
}) {
  const stamp = options.voided
    ? `<div style="text-align:center;color:#b00;border:2px solid #b00;font-weight:bold;letter-spacing:.2em;padding:2px;margin-top:6px">CANCELLED</div>`
    : '';

  return `<div style="${SHEET}">
<div style="${TAG}">${options.label}</div>
<div style="${SCHOOL}">$!{school_name}</div>
<div style="${ADDR}">$!{school_address}</div>
<div style="${TITLE}">${options.title} &nbsp; $!{academic_year}</div>
<table style="${TABLE}">
  <tr><td style="${KEY}">${options.numberLabel}</td><td style="${CELL}">{{${options.numberToken}}}</td><td style="${KEY}">Date</td><td style="${CELL}">$!{issue_date}</td></tr>
  <tr><td style="${KEY}">Student</td><td style="${CELL}">$!{student_name}</td><td style="${KEY}">Admission No.</td><td style="${CELL}">$!{admission_no}</td></tr>
  <tr><td style="${KEY}">Class</td><td style="${CELL}">$!{class} $!{section}</td><td style="${KEY}">Father</td><td style="${CELL}">$!{father_name}</td></tr>
  <tr><td style="${KEY}">Against receipt</td><td style="${CELL}">$!{receipt_no}</td><td style="${KEY}">Receipt dated</td><td style="${CELL}">$!{receipt_date}</td></tr>
  <!-- payment_summary, not payment_mode (0317): on a payment that arrived in
       parts this names every one of them, and on the ordinary single-mode
       receipt it is exactly what payment_mode and reference_no printed here
       before. Never blank, which is why it can be shipped in a starter — see
       the rule in the header. -->
  <tr><td style="${KEY}">Paid by</td><td style="${CELL}" colspan="3">$!{payment_summary}</td></tr>
</table>
<div style="${AMOUNT}">${options.amountLabel} &nbsp; $!{amount}</div>
<div style="${BAND}"><b>In words:</b> $!{amount_words}</div>
<div style="${BAND}"><b>${options.reasonLabel}:</b> $!{reason}</div>
<div style="${BAND}"><b>${options.approvedLabel}:</b> $!{approved_by} &nbsp;&nbsp; <b>On:</b> $!{decided_on}</div>
${stamp}
<div style="${SIGN}"><span>Received by (signature)</span><span>For $!{school_name}</span></div>
</div>`;
}

export interface ReversalStarter {
  kind: TemplateKind;
  name: string;
  html: string;
  /** Where a design of this kind is edited, for the button that opens it. */
  settingsPath: string;
  /** On the create button, and in its success toast. */
  noun: string;
}

export const CANCELLATION_NOTE: ReversalStarter = {
  kind: 'fee_cancellation_note',
  name: 'Cancellation Note',
  noun: 'cancellation note',
  settingsPath: '/settings/fee-cancellation-note',
  html: `<div>${sheet({
    label: 'Office Copy',
    title: 'FEE RECEIPT CANCELLATION NOTE',
    numberLabel: 'Note No.',
    numberToken: 'cancellation_no',
    amountLabel: 'Amount cancelled',
    reasonLabel: 'Reason for cancellation',
    approvedLabel: 'Cancelled by',
    voided: true,
  })}${sheet({
    label: 'Student Copy',
    title: 'FEE RECEIPT CANCELLATION NOTE',
    numberLabel: 'Note No.',
    numberToken: 'cancellation_no',
    amountLabel: 'Amount cancelled',
    reasonLabel: 'Reason for cancellation',
    approvedLabel: 'Cancelled by',
    voided: true,
  })}</div>`,
};

export const REFUND_VOUCHER: ReversalStarter = {
  kind: 'fee_refund_voucher',
  name: 'Refund Voucher',
  noun: 'refund voucher',
  settingsPath: '/settings/fee-refund-voucher',
  html: `<div>${sheet({
    label: 'Office Copy',
    title: 'FEE REFUND VOUCHER',
    numberLabel: 'Voucher No.',
    numberToken: 'refund_no',
    amountLabel: 'Amount refunded',
    reasonLabel: 'Reason for refund',
    approvedLabel: 'Approved by',
    voided: false,
  })}${sheet({
    label: 'Student Copy',
    title: 'FEE REFUND VOUCHER',
    numberLabel: 'Voucher No.',
    numberToken: 'refund_no',
    amountLabel: 'Amount refunded',
    reasonLabel: 'Reason for refund',
    approvedLabel: 'Approved by',
    voided: false,
  })}</div>`,
};

export const REVERSAL_KINDS = ['fee_cancellation_note', 'fee_refund_voucher'] as const;
export type ReversalKind = (typeof REVERSAL_KINDS)[number];

export function isReversalKind(kind: TemplateKind): kind is ReversalKind {
  return (REVERSAL_KINDS as readonly string[]).includes(kind);
}

export const REVERSALS: Record<ReversalKind, ReversalStarter> = {
  fee_cancellation_note: CANCELLATION_NOTE,
  fee_refund_voucher: REFUND_VOUCHER,
};
