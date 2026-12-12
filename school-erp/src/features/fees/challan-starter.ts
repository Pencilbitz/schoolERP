/**
 * The challan a school starts from.
 *
 * Three copies on one sheet — Bank, School, Student — because that is what a
 * challan IS: the bank keeps one, stamps two, and the family brings one back.
 * A one-copy challan would be printed three times and the numbers would match,
 * which is worse than useless at a counter.
 *
 * Same rules as every other starter here: inline styles, because `<style>` is a
 * forbidden tag and would be stripped by the first Save; only tokens the print
 * path answers; and one `{{line_…}}` row that repeats per payable line.
 */

const COPY =
  'border:1px solid #333;padding:7px 9px;margin-bottom:7px;' +
  'font-family:system-ui,sans-serif;font-size:10px;line-height:1.4;color:#111';
const TAG = 'text-align:right;font-size:9px;font-weight:bold';
const SCHOOL = 'text-align:center;font-size:13px;font-weight:bold';
const ADDR = 'text-align:center;font-size:9px';
const TITLE =
  'text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;' +
  'margin-top:5px;margin-bottom:5px;padding-top:2px;padding-bottom:2px';
const TABLE = 'width:100%;border-collapse:collapse';
const CELL = 'border:1px solid #333;padding:2px 4px';
const KEY = `${CELL};font-weight:bold;width:18%`;
const TH = `${CELL};background:#111;color:#fff;font-size:9px`;
const NUM = `${CELL};text-align:right`;
const BAND = 'border:1px solid #333;border-top:0;padding:2px 4px;font-weight:bold';
const SIGN = 'margin-top:14px;font-size:9px;text-align:right;font-weight:bold';

const copy = (label: string) => `<div style="${COPY}">
<div style="${TAG}">${label}</div>
<div style="${SCHOOL}">$!{school_name}</div>
<div style="${ADDR}">$!{school_address}</div>
<div style="${TITLE}">FEE CHALLAN &nbsp; $!{academic_year}</div>
<table style="${TABLE}">
  <tr><td style="${KEY}">Challan No.</td><td style="${CELL}">$!{challan_no}</td><td style="${KEY}">Issued</td><td style="${CELL}">$!{issue_date}</td></tr>
  <tr><td style="${KEY}">Student</td><td style="${CELL}">$!{student_name}</td><td style="${KEY}">Admission No.</td><td style="${CELL}">$!{admission_no}</td></tr>
  <tr><td style="${KEY}">Class</td><td style="${CELL}">$!{class} $!{section}</td><td style="${KEY}">Pay by</td><td style="${CELL}">$!{valid_till}</td></tr>
</table>
<table style="${TABLE};margin-top:4px">
  <thead><tr><th style="${TH}">S.No</th><th style="${TH}">Fee Head</th><th style="${TH}">Instalment</th><th style="${TH}">Due Date</th><th style="${TH}">Amount</th></tr></thead>
  <tbody>
    <tr>
      <td style="${CELL};width:7%">$!{line_no}</td>
      <!-- The year rides under the head rather than in a column of its own.
           It is empty on every line of an ordinary challan, and a column that
           is blank on nine slips in ten is a column a bank clerk reads past.
           On the one slip that carries an arrear it is the first thing under
           the head, which is where it has to be. -->
      <td style="${CELL}">$!{line_particular}<span style="display:block;font-size:9px;letter-spacing:.04em;text-transform:uppercase;color:#666">$!{line_session}</span></td>
      <td style="${CELL}">$!{line_installment}</td>
      <td style="${CELL}">$!{line_due_date}</td>
      <td style="${NUM};width:18%">$!{line_amount}</td>
    </tr>
    <tr><td colspan="4" style="${NUM};font-weight:bold">Total payable</td><td style="${NUM};font-weight:bold">$!{total_amount}</td></tr>
  </tbody>
</table>
<div style="${BAND}">In words: $!{total_words}</div>
<div style="${BAND}">Bank: $!{bank_name} &nbsp; A/c: $!{bank_account_no} &nbsp; IFSC: $!{bank_ifsc} &nbsp; Branch: $!{bank_branch}</div>
<div style="${SIGN}">Bank Stamp &amp; Signature</div>
</div>`;

export const CHALLAN_STARTER = {
  name: 'Fee Challan',
  html: `<div>${copy('Bank Copy')}${copy('School Copy')}${copy('Student Copy')}</div>`,
};
