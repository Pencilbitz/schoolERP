/**
 * The report card a school starts from.
 *
 * Same rules as every other starter: inline styles only, because `<style>` is a
 * forbidden tag; and every token used is one the print path answers.
 *
 * The subject table is ONE row carrying `{{line_…}}` tokens, repeated per
 * subject at print time by the same engine the fee receipt uses.
 */

const BODY = 'font-family:system-ui,sans-serif;font-size:12px;line-height:1.5;color:#111;padding:4px';
const HEAD = 'text-align:center;border-bottom:2px solid #333;padding-bottom:8px';
const SCHOOL = 'font-size:19px;font-weight:bold';
const ADDR = 'font-size:11px';
const TITLE =
  'text-align:center;font-size:14px;font-weight:bold;text-transform:uppercase;' +
  'letter-spacing:1px;margin-top:12px;margin-bottom:10px';
const FACTS = 'width:100%;border-collapse:collapse;margin-bottom:10px';
const FKEY = 'padding:2px 0;font-weight:bold;width:16%;font-size:11px';
const FVAL = 'padding:2px 0;font-size:11px';
const TABLE = 'width:100%;border-collapse:collapse;margin-top:4px';
const TH = 'border:1px solid #333;padding:5px 6px;font-size:11px;background:#f0f0f0;text-align:left';
const CELL = 'border:1px solid #333;padding:5px 6px';
const NUM = 'border:1px solid #333;padding:5px 6px;text-align:right';
const MID = 'border:1px solid #333;padding:5px 6px;text-align:center';
const SUMMARY = 'width:100%;border-collapse:collapse;margin-top:12px';
const SKEY = 'border:1px solid #333;padding:6px 8px;font-weight:bold;background:#f7f7f7';
const SVAL = 'border:1px solid #333;padding:6px 8px;text-align:center;font-weight:bold';
const NOTE = 'font-size:10px;color:#444;margin-top:14px';
const SIGN = 'display:flex;justify-content:space-between;margin-top:34px;font-size:11px';

export const REPORT_CARD_STARTER = {
  name: 'Report Card',
  html: `<div style="${BODY}">
<div style="${HEAD}">
  <div style="${SCHOOL}">$!{school_name}</div>
  <div style="${ADDR}">$!{school_address}</div>
  <div style="${ADDR}">Tel: $!{school_phone}</div>
</div>

<div style="${TITLE}">$!{exam_name} &mdash; Report Card</div>

<table style="${FACTS}">
  <tr>
    <td style="${FKEY}">Name</td><td style="${FVAL}">$!{student_name}</td>
    <td style="${FKEY}">Class</td><td style="${FVAL}">$!{class} $!{section}</td>
  </tr>
  <tr>
    <td style="${FKEY}">Adm. No.</td><td style="${FVAL}">$!{admission_no}</td>
    <td style="${FKEY}">Roll No.</td><td style="${FVAL}">$!{roll_no}</td>
  </tr>
  <tr>
    <td style="${FKEY}">Session</td><td style="${FVAL}">$!{academic_year}</td>
    <td style="${FKEY}">Date</td><td style="${FVAL}">$!{date}</td>
  </tr>
</table>

<table style="${TABLE}">
  <thead>
    <tr>
      <th style="${TH}">S.No</th>
      <th style="${TH}">Subject</th>
      <th style="${TH}">Max</th>
      <th style="${TH}">Obtained</th>
      <th style="${TH}">%</th>
      <th style="${TH}">Result</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="${MID};width:7%">$!{line_no}</td>
      <td style="${CELL}">$!{line_subject}</td>
      <td style="${NUM};width:12%">$!{line_max}</td>
      <td style="${NUM};width:14%">$!{line_marks}</td>
      <td style="${NUM};width:12%">$!{line_percent}</td>
      <td style="${MID};width:14%">$!{line_result}</td>
    </tr>
  </tbody>
</table>

<table style="${SUMMARY}">
  <tr>
    <td style="${SKEY}">Total</td>
    <td style="${SVAL}">$!{total_marks} / $!{total_max}</td>
    <td style="${SKEY}">Percentage</td>
    <td style="${SVAL}">$!{percentage}</td>
    <td style="${SKEY}">Grade</td>
    <td style="${SVAL}">$!{grade}</td>
    <td style="${SKEY}">Rank</td>
    <td style="${SVAL}">$!{rank} of $!{rank_of}</td>
  </tr>
</table>

<p style="${NOTE}">
  Result: <strong>$!{result}</strong>. The percentage is calculated over
  $!{subjects_counted} subject(s) actually sat; $!{absent_count} paper(s) marked AB are excluded
  rather than counted as zero.
</p>

<div style="${SIGN}">
  <div>Class Teacher</div>
  <div>Parent&rsquo;s Signature</div>
  <div style="text-align:right">
    <div style="font-weight:bold">$!{signatory_name}</div>
    <div>$!{signatory_role}</div>
  </div>
</div>
</div>`,
};
