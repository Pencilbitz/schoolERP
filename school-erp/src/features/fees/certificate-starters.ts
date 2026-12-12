import type { CertificateKind } from '@/features/fees/certificate-kinds';

/**
 * The certificate designs a school starts from.
 *
 * Same reasoning as the receipt starters, and the same rules: every style is
 * inline, because `<style>` is a forbidden tag and a stylesheet would be
 * stripped by the first Save; every token used is one the print path actually
 * answers; and the particulars table is one row carrying `{{line_…}}` tokens,
 * repeated per line at print time.
 *
 * One design each rather than three. A receipt is a form with a house style and
 * schools argue about it; a certificate is a letter — a paragraph, a table, a
 * signature — and offering three variations of the same paragraph would be
 * choice for its own sake.
 */

const BODY =
  'font-family:system-ui,sans-serif;font-size:12px;line-height:1.6;color:#111;padding:6px';
const HEAD = 'text-align:center;border-bottom:2px solid #333;padding-bottom:8px';
const SCHOOL = 'font-size:19px;font-weight:bold';
const ADDR = 'font-size:11px';
const TITLE =
  'text-align:center;font-size:14px;font-weight:bold;text-transform:uppercase;' +
  'letter-spacing:1px;margin-top:14px;margin-bottom:12px';
const TABLE = 'width:100%;border-collapse:collapse;margin-top:10px';
const TH = 'border:1px solid #333;padding:5px 6px;font-size:11px;background:#f0f0f0;text-align:left';
const CELL = 'border:1px solid #333;padding:5px 6px';
const NUM = `${CELL};text-align:right`;
const FACT = 'padding:2px 0';
const FACT_KEY = 'padding:2px 0;font-weight:bold;width:32%';
const SERIAL = 'display:flex;justify-content:space-between;font-size:11px;margin-bottom:10px';
const SIGN = 'margin-top:38px;text-align:right;font-weight:bold';
const NOTE = 'font-size:10px;color:#444;margin-top:22px';

const header = `
<div style="${HEAD}">
  <div style="${SCHOOL}">$!{school_name}</div>
  <div style="${ADDR}">$!{school_address}</div>
  <div style="${ADDR}">Tel: $!{school_phone} &nbsp;&nbsp; Email: $!{school_email}</div>
</div>`;

/**
 * The number the certificate is filed under, and the day it went out.
 *
 * `$!{certificate_no}` is filled by the series on the numbering screen, taken as
 * the certificate is issued and recorded in the register (0093). It is in the
 * starter rather than left to the school to add, because a certificate that
 * consumes a number and does not print it is indistinguishable — from the
 * paper — from one that was never numbered at all.
 *
 * Same shape as the transfer certificate's serial line, which is the line an
 * office already knows how to read.
 */
const serial = `
<div style="${SERIAL}">
  <span><strong>Certificate No.:</strong> $!{certificate_no}</span>
  <span><strong>Date of issue:</strong> $!{date}</span>
</div>`;

const facts = `
<table style="width:100%;border-collapse:collapse;margin-top:6px">
  <tr><td style="${FACT_KEY}">Student Name</td><td style="${FACT}">$!{student_name}</td></tr>
  <tr><td style="${FACT_KEY}">Admission No.</td><td style="${FACT}">$!{admission_no}</td></tr>
  <tr><td style="${FACT_KEY}">Class &amp; Section</td><td style="${FACT}">$!{class} $!{section}</td></tr>
  <tr><td style="${FACT_KEY}">Father&rsquo;s Name</td><td style="${FACT}">$!{father_name}</td></tr>
  <tr><td style="${FACT_KEY}">Academic Session</td><td style="${FACT}">$!{academic_year}</td></tr>
</table>`;

/**
 * The signature block.
 *
 * `$!{signatory_name}` and `$!{signatory_role}` come from Fee Settings →
 * General. A school that has not set one gets the same blank signature line it
 * got before the setting existed — the tokens render empty, never literally.
 */
const signature = (note: string) => `
<div style="${SIGN}">
  <div>For $!{school_name}</div>
  <div style="margin-top:34px">$!{signatory_name}</div>
  <div style="font-weight:normal;font-size:11px">$!{signatory_role}</div>
</div>
<p style="${NOTE}">${note}</p>`;

const paid = `<div style="${BODY}">
${header}
<div style="${TITLE}">Paid Fee Certificate</div>
${serial}
<p>This is to certify that the following fees have been received from:</p>
${facts}
<table style="${TABLE}">
  <thead>
    <tr>
      <th style="${TH}">S.No</th>
      <th style="${TH}">Receipt No.</th>
      <th style="${TH}">Date</th>
      <th style="${TH}">Towards</th>
      <th style="${TH}">Mode</th>
      <th style="${TH}">Amount</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="${CELL};width:7%">$!{line_no}</td>
      <td style="${CELL}">$!{line_receipt_no}</td>
      <td style="${CELL}">$!{line_date}</td>
      <td style="${CELL}">$!{line_particular}</td>
      <td style="${CELL}">$!{line_mode}</td>
      <td style="${NUM};width:18%">$!{line_amount}</td>
    </tr>
    <tr>
      <td colspan="5" style="${NUM};font-weight:bold">Total received</td>
      <td style="${NUM};font-weight:bold">$!{total_amount}</td>
    </tr>
  </tbody>
</table>
<p style="margin-top:10px"><strong>In words:</strong> $!{total_words}</p>
<p>Issued on $!{date} at the request of the parent/guardian.</p>
${signature(
  'This certificate is issued for the purpose of income tax or reimbursement claims and reflects payments received and not subsequently reversed as at the date of issue.',
)}
</div>`;

const due = `<div style="${BODY}">
${header}
<div style="${TITLE}">Fee Due Certificate</div>
${serial}
<p>This is to certify that the following fees remain outstanding against:</p>
${facts}
<table style="${TABLE}">
  <thead>
    <tr>
      <th style="${TH}">S.No</th>
      <th style="${TH}">Fee Head</th>
      <th style="${TH}">Instalment</th>
      <th style="${TH}">Due Date</th>
      <th style="${TH}">Charged</th>
      <th style="${TH}">Paid</th>
      <th style="${TH}">Still Due</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="${CELL};width:7%">$!{line_no}</td>
      <td style="${CELL}">$!{line_particular}</td>
      <td style="${CELL}">$!{line_installment}</td>
      <td style="${CELL}">$!{line_due_date}</td>
      <td style="${NUM}">$!{line_charged}</td>
      <td style="${NUM}">$!{line_paid}</td>
      <td style="${NUM}">$!{line_amount}</td>
    </tr>
    <tr>
      <td colspan="6" style="${NUM};font-weight:bold">Total outstanding</td>
      <td style="${NUM};font-weight:bold">$!{total_amount}</td>
    </tr>
  </tbody>
</table>
<p style="margin-top:10px"><strong>In words:</strong> $!{total_words}</p>
<p>Issued on $!{date}. Of $!{total_charged} charged for the session, $!{total_paid} has been received.</p>
${signature(
  'Late fees, if any, are calculated to the date of issue and may change. This certificate reflects the position as at $!{date}.',
)}
</div>`;

export const CERTIFICATE_STARTERS: Record<CertificateKind, { name: string; html: string }> = {
  fee_paid_certificate: { name: 'Paid Fee Certificate', html: paid },
  fee_due_certificate: { name: 'Fee Due Certificate', html: due },
};
