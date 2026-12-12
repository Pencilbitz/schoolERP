import type { PageSize } from '@/types/database';

/**
 * The receipt designs a school starts from.
 *
 * ── Why starters rather than a blank page ───────────────────────────────────
 * Nobody designs a fee receipt from nothing. Every Indian school's receipt is
 * the same document with a different header: a name and address block, the
 * receipt number and date, who paid, a table of what it was for, the amount in
 * words, a payment-mode line and a signature. Handing somebody an empty
 * CKEditor and a list of merge fields is how a school goes back to Word.
 *
 * ── Why every style is inline ───────────────────────────────────────────────
 * These used to carry one `<style>` block and tidy class names. It looked
 * right, and it was destroyed by the first Save: `style` is on the sanitiser's
 * FORBIDDEN_TAGS — correctly, because a stylesheet in a shared document can
 * reach outside its own template — so the block was stripped and the classes
 * left pointing at nothing. Borders, the black table head, the centred school
 * name: all gone, the moment somebody opened the design and pressed a button.
 *
 * Verbose beats deleted. Inline `style` attributes are on the allow-list and
 * pass through the property filter, so what a school sees in the wizard is what
 * survives every save afterwards. It is also what CKEditor's own table tools
 * emit, so hand edits and generated markup end up in the same shape.
 *
 * ── The particulars table ───────────────────────────────────────────────────
 * One row, carrying `{{line_…}}` tokens, repeated once per fee line at print
 * time. See `expandRows` in features/templates/merge.ts for why the rule is
 * "a row that mentions a line token" rather than an opening and closing marker.
 *
 * Only tokens that actually exist are used — a starter carrying `$!{roll_no}`
 * would print the literal text `$!{roll_no}` on a parent's receipt, which is
 * worse than not showing the roll number. That rule used to rule out a
 * concession or a fine as well, because a receipt allocation recorded what was
 * paid against which head and instalment and nothing else.
 *
 * ── The penalty and the concession (0542) ───────────────────────────────────
 * Both are recorded now — the fine since 0064 and the concession since 0542 —
 * and the print path answers `$!{total_fine}`, `$!{total_concession}`,
 * `$!{concession_names}` and a `line_` token for each. So they belong on a
 * starter, and the only question was where.
 *
 * NOT as columns. A "Concession" column is blank down every row of every
 * receipt a school without concessions prints, and a starter cannot know which
 * kind of school it is being handed to; a seven-column particulars table on an
 * A5 half-sheet is also how a receipt stops being readable at a counter. So the
 * table is left as it was, and both facts are stated as bands under it, wrapped
 * in `#if` — present on the receipts they are true of and absent, whitespace
 * and all, on the rest. That is the one thing a designed template can do which a
 * fixed column cannot.
 */

export interface ReceiptStarter {
  id: string;
  name: string;
  /** What a school recognises it by, in one line. */
  summary: string;
  sizes: PageSize[];
  /** Two copies on the sheet, and what each is labelled. */
  copies: string[];
  html: (size: PageSize) => string;
}

/* -------------------------------------------------------------------------- */
/* Inline style vocabulary                                                    */
/*                                                                            */
/* Named here so three designs cannot drift into three sets of borders, and so */
/* every declaration can be checked once against the sanitiser's property      */
/* filter. `position` is absent because it is not on that list — a receipt tag */
/* is right-aligned text, not an absolutely placed box.                        */
/* -------------------------------------------------------------------------- */

const COPY =
  'border:1px solid #333;padding:8px 10px;margin-bottom:10px;' +
  'font-family:system-ui,sans-serif;font-size:11px;line-height:1.45;color:#111';
const TAG = 'text-align:right;font-size:10px';
const HEAD = 'text-align:center';
const SCHOOL = 'font-size:15px;font-weight:bold';
const ADDR = 'font-size:10px';
const TITLE =
  'text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;' +
  'margin-top:6px;margin-bottom:6px;padding-top:2px;padding-bottom:2px';
const TABLE = 'width:100%;border-collapse:collapse';
const CELL = 'border:1px solid #333;padding:3px 5px';
const KEY = `${CELL};font-weight:bold;width:15%`;
const TH = 'border:1px solid #333;padding:3px 5px;font-size:10px;background:#111;color:#fff';
const NUM = `${CELL};text-align:right`;
const BAND = 'border:1px solid #333;border-top:0;padding:3px 5px;font-weight:bold';
const SIGN = 'text-align:right;font-weight:bold;margin-top:18px;font-size:10px';
const NOTE = 'font-size:9px;margin-top:6px';

const header = (copy: string, withContacts: boolean) => `
<div style="${TAG}">${copy}</div>
<div style="${HEAD}">
  <div style="${SCHOOL}">$!{school_name}</div>
  <div style="${ADDR}">$!{address}</div>
  ${withContacts ? `<div style="${ADDR}">Tel: $!{phone} &nbsp; Email: $!{email}</div>` : ''}
</div>
<div style="${TITLE}">FEE RECEIPT $!{academic_year}</div>`;

/**
 * The row that becomes every row.
 *
 * `columns` differ between starters, so the repeating row is built from the
 * same four tokens rather than written out three times and drifting.
 */
const lineRow = (withInstalment: boolean) => `
    <tr>
      <td style="${CELL};width:8%">$!{line_no}</td>
      <td style="${CELL}">$!{line_particular}</td>
      ${withInstalment ? `<td style="${CELL}">$!{line_installment}</td>` : ''}
      <td style="${NUM};width:22%">$!{line_amount}</td>
    </tr>`;

const totalRow = (span: number) => `
    <tr>
      <td colspan="${span}" style="${NUM};font-weight:bold">Total</td>
      <td style="${NUM};font-weight:bold">$!{fee_amount}</td>
    </tr>`;

/**
 * What the total is made of, where there is anything to say (0542).
 *
 * Two bands, each behind its own `#if`, so an ordinary receipt — no concession,
 * no penalty — prints exactly the document it printed before. The directives are
 * resolved before any token is substituted and before the rows expand, so a band
 * that is false does not leave a gap where it was. See `renderDirectives`.
 *
 * The concession band names the SCHEMES as well as the figure. "Concession:
 * ₹1,700.00" on its own is a number a family cannot check; "Concession:
 * ₹1,700.00 (Staff ward · Sibling)" is the sentence the office can stand behind
 * when they are asked — which is the whole reason the receipt was asked to carry
 * it. `concession_names` is empty rather than absent when a school has recorded
 * no names, so the brackets are inside the same `#if` as the figure.
 *
 * The late-fee band says what part of the total was penalty. The particulars
 * table shows the fee, so without this a family holding a ₹6,200 receipt that
 * itemises ₹6,000 has 200 rupees on the paper that nothing accounts for.
 */
const breakdown = `
#if($!{total_concession})<div style="${BAND}">Concession allowed: $!{total_concession}#if($!{concession_names}) &nbsp;($!{concession_names})#end</div>#end
#if($!{total_fine})<div style="${BAND}">Of which late fee: $!{total_fine}</div>#end`;

const footer = `${breakdown}
<div style="${BAND}">Amount in words: $!{amount_words}</div>
<!-- payment_summary, not payment_mode (0317): on a payment that arrived in
     parts this names every one of them with its figure, and on an ordinary
     single-mode receipt it is exactly what payment_mode printed here before,
     plus the reference. Never blank, which is what lets a starter carry it. -->
<div style="${BAND}">Payment Mode: $!{payment_summary} &nbsp;&nbsp; Date: $!{payment_date}</div>
<div style="${SIGN}">Cashier / Manager</div>
<p style="${NOTE}"><strong>Note:</strong> Parents are requested to preserve this receipt. Fees once
paid are not refunded or transferred. Cheques are subject to realisation.</p>`;

function simple(copy: string): string {
  return `<div style="${COPY}">
${header(copy, false)}
<table style="${TABLE}">
  <tr><td style="${KEY}">Receipt No.</td><td style="${CELL}">$!{receipt_no}</td><td style="${KEY}">Receipt Date</td><td style="${CELL}">$!{payment_date}</td></tr>
  <tr><td style="${KEY}">Student Name</td><td style="${CELL}">$!{student_name}</td><td style="${KEY}">Admission No.</td><td style="${CELL}">$!{admission_no}</td></tr>
  <tr><td style="${KEY}">Class &amp; Section</td><td style="${CELL}">$!{class} $!{section}</td><td style="${KEY}">Mobile No.</td><td style="${CELL}">$!{phone}</td></tr>
</table>
<table style="${TABLE};margin-top:6px">
  <thead>
    <tr><th style="${TH}">S.No</th><th style="${TH}">Particulars</th><th style="${TH}">Amount</th></tr>
  </thead>
  <tbody>${lineRow(false)}${totalRow(2)}
  </tbody>
</table>
${footer}
</div>`;
}

function withParents(copy: string): string {
  return `<div style="${COPY}">
${header(copy, false)}
<table style="${TABLE}">
  <tr><td style="${KEY}">Receipt No.</td><td style="${CELL}">$!{receipt_no}</td><td style="${KEY}">Receipt Date</td><td style="${CELL}">$!{payment_date}</td></tr>
  <tr><td style="${KEY}">Student Name</td><td style="${CELL}">$!{student_name}</td><td style="${KEY}">Admission No.</td><td style="${CELL}">$!{admission_no}</td></tr>
  <tr><td style="${KEY}">Father&rsquo;s Name</td><td style="${CELL}">$!{father_name}</td><td style="${KEY}">Mother&rsquo;s Name</td><td style="${CELL}">$!{mother_name}</td></tr>
  <tr><td style="${KEY}">Class &amp; Section</td><td style="${CELL}">$!{class} $!{section}</td><td style="${KEY}">Mobile No.</td><td style="${CELL}">$!{phone}</td></tr>
</table>
<table style="${TABLE};margin-top:6px">
  <thead>
    <tr><th style="${TH}">S.No</th><th style="${TH}">Particulars</th><th style="${TH}">Instalment</th><th style="${TH}">Amount</th></tr>
  </thead>
  <tbody>${lineRow(true)}${totalRow(3)}
  </tbody>
</table>
${footer}
</div>`;
}

function detailed(copy: string): string {
  return `<div style="${COPY}">
${header(copy, true)}
<table style="${TABLE}">
  <tr><td style="${KEY}">Receipt No.</td><td style="${CELL}">$!{receipt_no}</td><td style="${KEY}">Receipt Date</td><td style="${CELL}">$!{payment_date}</td></tr>
  <tr><td style="${KEY}">Student Name</td><td style="${CELL}">$!{student_name}</td><td style="${KEY}">Admission No.</td><td style="${CELL}">$!{admission_no}</td></tr>
  <tr><td style="${KEY}">Father&rsquo;s Name</td><td style="${CELL}">$!{father_name}</td><td style="${KEY}">Class</td><td style="${CELL}">$!{class} $!{section}</td></tr>
  <tr><td style="${KEY}">Mother&rsquo;s Name</td><td style="${CELL}">$!{mother_name}</td><td style="${KEY}">Mobile No.</td><td style="${CELL}">$!{phone}</td></tr>
  <tr><td style="${KEY}">Session</td><td style="${CELL}">$!{academic_year}</td><td style="${KEY}">Address</td><td style="${CELL}">$!{address}</td></tr>
</table>
<table style="${TABLE};margin-top:6px">
  <thead>
    <tr><th style="${TH}">S.No</th><th style="${TH}">Particulars</th><th style="${TH}">Instalment</th><th style="${TH}">Amount</th></tr>
  </thead>
  <tbody>${lineRow(true)}${totalRow(3)}
  </tbody>
</table>
${footer}
<div style="${BAND};border-top:1px solid #333">Remarks:</div>
</div>`;
}

export const RECEIPT_STARTERS: ReceiptStarter[] = [
  {
    id: 'simple',
    name: 'Simple — two copies',
    summary:
      'Name, class and contact, with a three-column particulars table. The commonest layout.',
    sizes: ['A4', 'A5', 'A6'],
    copies: ['Parent Copy', 'School Copy'],
    html: () => `<div>${simple('Parent Copy')}${simple('School Copy')}</div>`,
  },
  {
    id: 'parents',
    name: "With parents' names",
    summary: "Adds father's and mother's names, and an instalment column.",
    sizes: ['A4', 'A5'],
    copies: ['Parent Copy', 'School Copy'],
    html: () => `<div>${withParents('Parent Copy')}${withParents('School Copy')}</div>`,
  },
  {
    id: 'detailed',
    name: 'Detailed — full particulars',
    summary:
      'School contacts in the header, session and address in the field block, instalment on every line.',
    sizes: ['A4'],
    copies: ['Office Copy', 'Parent Copy'],
    html: () => `<div>${detailed('Office Copy')}${detailed('Parent Copy')}</div>`,
  },
];

export function startersFor(size: PageSize): ReceiptStarter[] {
  return RECEIPT_STARTERS.filter((starter) => starter.sizes.includes(size));
}
